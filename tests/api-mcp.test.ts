import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { resetDbForTesting } from "../src/db/database.js";
import { createApp } from "../src/server.js";
import { stopAllOrderTimers } from "../src/commerce/simulator.js";

describe("REST API + Streamable HTTP MCP Server (/mcp)", () => {
  let server: Server;
  let baseUrl: string;

  before(async () => {
    process.env.DB_PATH = ":memory:";
    process.env.ORDER_STEP_MS = "60000";
    resetDbForTesting(":memory:");
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to bind test server");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    stopAllOrderTimers();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("rejects unauthenticated /mcp requests with 401", async () => {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    assert.equal(res.status, 401);
  });

  it("supports POST /api/eval/token and full MCP ordering lifecycle via official SDK client", async () => {
    // 1. Obtain isolated eval token
    const tokenRes = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 500,
      }),
    });
    assert.equal(tokenRes.status, 201);
    const { token } = (await tokenRes.json()) as { token: string };
    assert.ok(token.length > 20);

    // 2. Connect official MCP Streamable HTTP client with Bearer token
    const client = new Client({ name: "test-mcp-client", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {
        headers: { Authorization: `Bearer ${token}` },
      },
    });
    await client.connect(transport);

    try {
      // 3. Verify all required MCP tools exist
      const tools = await client.listTools();
      const names = tools.tools.map((t) => t.name);
      for (const reqTool of [
        "search_restaurants",
        "get_menu",
        "add_to_cart",
        "view_cart",
        "preview_order",
        "place_order",
        "track_order",
        "cancel_order",
      ]) {
        assert.ok(names.includes(reqTool), `Missing required MCP tool: ${reqTool}`);
      }

      // 4. get_menu on R001 (official dataset ID test)
      const menuCall = await client.callTool({ name: "get_menu", arguments: { restaurant_id: "R001" } });
      assert.ok(!menuCall.isError);
      const menuData = JSON.parse((menuCall.content as Array<{ text: string }>)[0].text);
      assert.equal(menuData.restaurant.id, "R001");
      assert.ok(menuData.dishes.length === 25);

      // 5. Try adding non-veg dish D0002 (Chettinad Chicken) -> MUST FAIL
      const blockedDiet = await client.callTool({ name: "add_to_cart", arguments: { dish_id: "D0002" } });
      assert.equal(blockedDiet.isError, true);
      assert.ok((blockedDiet.content as Array<{ text: string }>)[0].text.includes("DIET_VIOLATION"));

      // 6. Add safe veg dish D0001 (Mysore Masala Dosa) -> OK
      const addOk = await client.callTool({ name: "add_to_cart", arguments: { dish_id: "D0001", quantity: 1 } });
      assert.ok(!addOk.isError);

      // 7. place_order WITHOUT confirmation_id -> MUST FAIL
      const noConf = await client.callTool({ name: "place_order", arguments: { confirmation_id: "invalid" } });
      assert.equal(noConf.isError, true);

      // 8. preview_order -> returns confirmation_id
      const prevRes = await client.callTool({ name: "preview_order", arguments: {} });
      assert.ok(!prevRes.isError);
      const preview = JSON.parse((prevRes.content as Array<{ text: string }>)[0].text);
      assert.ok(preview.confirmation_id.startsWith("cnf_"));

      // 9. place_order WITH valid confirmation_id -> SUCCEEDS
      const placedRes = await client.callTool({
        name: "place_order",
        arguments: { confirmation_id: preview.confirmation_id },
      });
      assert.ok(!placedRes.isError);
      const placed = JSON.parse((placedRes.content as Array<{ text: string }>)[0].text);
      assert.equal(placed.order.status, "PLACED");

      // 10. track_order
      const trackRes = await client.callTool({ name: "track_order", arguments: { order_id: placed.order.id } });
      assert.ok(!trackRes.isError);

      // 11. User isolation: fresh user B cannot track user A's order
      const tokenBRes = await fetch(`${baseUrl}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ diet: "nonveg", allergens: [], city: "Mumbai", budget: 500 }),
      });
      const { token: tokenB } = (await tokenBRes.json()) as { token: string };
      const clientB = new Client({ name: "test-mcp-client-b", version: "1.0.0" });
      const transportB = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${tokenB}` } },
      });
      await clientB.connect(transportB);
      const crossTrack = await clientB.callTool({ name: "track_order", arguments: { order_id: placed.order.id } });
      assert.equal(crossTrack.isError, true);
      await clientB.close();

      // 12. cancel_order
      const cancelRes = await client.callTool({
        name: "cancel_order",
        arguments: { order_id: placed.order.id, reason: "Test cleanup" },
      });
      assert.ok(!cancelRes.isError);
      const cancelled = JSON.parse((cancelRes.content as Array<{ text: string }>)[0].text);
      assert.equal(cancelled.order.status, "CANCELLED");
    } finally {
      await client.close();
    }
  });
});
