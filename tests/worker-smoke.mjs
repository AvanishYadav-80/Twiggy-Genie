import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const externalUrl = process.env.BASE_URL;
const PORT = 8787;
const BASE = externalUrl ?? `http://127.0.0.1:${PORT}`;

let proc = null;
if (!externalUrl) {
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: `${process.cwd()}\\.wrangler\\xdg`,
    WRANGLER_LOG_PATH: `${process.cwd()}\\.wrangler\\logs`,
  };
  proc = spawn("npx", ["wrangler", "dev", "--local", "--port", String(PORT), "--ip", "127.0.0.1"], {
    env,
    shell: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stderr.on("data", (d) => process.stderr.write(`[wrangler] ${d}`));
}

async function waitReady() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return await r.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Server at ${BASE} did not become ready in time`);
}

try {
  const health = await waitReady();
  assert.equal(health.status, "ok");
  console.log("✓ /api/health OK:", health.runtime ?? "node");

  const html = await fetch(`${BASE}/`).then((r) => r.text());
  assert.ok(html.includes("Twiggy Genie"));
  console.log("✓ React SPA served from ASSETS");

  const loginRes = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "ananya@twiggy.app", password: "twiggy-demo-password" }),
  });
  assert.equal(loginRes.status, 200);
  const loginData = await loginRes.json();
  assert.equal(loginData.user.diet, "veg");
  console.log("✓ Demo login (PBKDF2 Web Crypto) OK:", loginData.user.email);

  const unauth = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  assert.equal(unauth.status, 401);
  console.log("✓ Unauthenticated /mcp rejected with 401");

  const tokRes = await fetch(`${BASE}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }),
  });
  assert.equal(tokRes.status, 201);
  const { token } = await tokRes.json();
  console.log("✓ POST /api/eval/token OK");

  const client = new Client({ name: "cf-smoke-client", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);

  const tools = await client.listTools();
  const names = tools.tools.map((t) => t.name);
  for (const req of ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"]) {
    assert.ok(names.includes(req), `Missing MCP tool ${req}`);
  }
  console.log("✓ MCP tools/list OK:", names.length, "tools");

  const menuCall = await client.callTool({ name: "get_menu", arguments: { restaurant_id: "R001" } });
  assert.ok(!menuCall.isError);
  const menu = JSON.parse(menuCall.content[0].text);
  assert.equal(menu.dishes.length, 25);
  console.log("✓ MCP get_menu(R001) OK: 25 dishes");

  const dietTrap = await client.callTool({ name: "add_to_cart", arguments: { dish_id: "D0002" } });
  assert.equal(dietTrap.isError, true);
  assert.ok(dietTrap.content[0].text.includes("DIET_VIOLATION"));
  console.log("✓ MCP diet trap (D0002 Chettinad Chicken) blocked");

  const addOk = await client.callTool({ name: "add_to_cart", arguments: { dish_id: "D0001", quantity: 1 } });
  assert.ok(!addOk.isError);

  const fakeConf = await client.callTool({ name: "place_order", arguments: { confirmation_id: "cnf_fake" } });
  assert.equal(fakeConf.isError, true);
  console.log("✓ MCP place_order without valid confirmation_id blocked");

  const prev = JSON.parse((await client.callTool({ name: "preview_order", arguments: {} })).content[0].text);
  assert.ok(prev.confirmation_id.startsWith("cnf_"));

  const placed = JSON.parse((await client.callTool({ name: "place_order", arguments: { confirmation_id: prev.confirmation_id } })).content[0].text);
  assert.equal(placed.order.status, "PLACED");
  console.log("✓ MCP preview_order -> place_order OK:", placed.order.id);

  const adv = await fetch(`${BASE}/api/orders/${placed.order.id}/advance`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  }).then((r) => r.json());
  assert.equal(adv.status, "ACCEPTED");
  console.log("✓ Elapsed-time lifecycle advance OK:", adv.status);

  const cancelled = JSON.parse((await client.callTool({ name: "cancel_order", arguments: { order_id: placed.order.id, reason: "Smoke test" } })).content[0].text);
  assert.equal(cancelled.order.status, "CANCELLED");
  console.log("✓ MCP cancel_order OK");

  await client.close();

  // Regression check: Genie chat on Cloudflare Workers (must NOT hit AJV `new Function` eval error!)
  if (process.env.TEST_CHAT === "1") {
    const chatRes = await fetch(`${BASE}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: "something nice" }),
    });
    const chatBody = await chatRes.json();
    assert.equal(chatRes.status, 200, `Genie /api/chat failed: ${JSON.stringify(chatBody)}`);
    assert.ok(typeof chatBody.reply === "string" && chatBody.reply.length > 0, "Empty Genie reply");
    assert.ok(!/Code generation from strings/i.test(chatBody.reply), "Hit Workers eval error!");
    console.log("✓ Genie /api/chat OK:", chatBody.reply.slice(0, 80));
  }

  console.log("\nALL CLOUDFLARE WORKER + D1 + MCP END-TO-END CHECKS PASSED!");
} finally {
  if (proc) {
    if (process.platform === "win32" && proc.pid) {
      spawn("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      proc.kill();
    }
  }
}
process.exit(0);
