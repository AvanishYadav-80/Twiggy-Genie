import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import type { Env } from "./env.js";
import {
  createEvalUserAndToken,
  createUserAccount,
  loginUser,
  resolveUserFromAuthHeader,
  updateUserProfile,
} from "./auth.js";
import {
  addGroupOrderItem,
  addToCart,
  advanceOrderStatus,
  cancelOrder,
  clearCart,
  createGroupOrder,
  getContextualSuggestions,
  getGroupOrder,
  getMenu,
  getOrderById,
  getUserPreferencesSummary,
  listUserOrders,
  placeOrder,
  previewOrder,
  searchDishesAcrossCity,
  searchRestaurants,
  syncGroupOrderToHostCart,
  updateCartItem,
  viewCart,
} from "./service.js";
import { handleWorkerMcpRequest } from "./mcp.js";
import { clearChatHistory, loadChatHistory, resolveWorkerLlmProvider, runWorkerGenieTurn } from "./genie.js";
import { AppError, KNOWN_ALLERGENS, KNOWN_CITIES, type User } from "../src/shared/types.js";

type AppEnv = {
  Bindings: Env;
  Variables: { user: User };
};

const app = new Hono<AppEnv>();

app.use("*", cors({ origin: (o) => o || "*", credentials: true }));

function numParam(value: string | undefined): number | undefined {
  if (value === undefined || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function handleErr(c: Context, err: unknown) {
  if (err instanceof AppError) {
    return c.json({ error: err.code, message: err.message, details: err.details }, err.status as any);
  }
  console.error("Worker route error:", err);
  return c.json({ error: "INTERNAL_ERROR", message: err instanceof Error ? err.message : "Unexpected error" }, 500);
}

async function requireAuth(c: Context<AppEnv>, next: () => Promise<void>) {
  const header = c.req.header("authorization") || (c.req.query("token") ? `Bearer ${c.req.query("token")}` : null);
  const user = await resolveUserFromAuthHeader(c.env, header);
  if (!user) {
    return c.json(
      { error: "UNAUTHORIZED", message: "Missing or invalid Bearer token. Obtain one via /api/auth/login or POST /api/eval/token." },
      401,
    );
  }
  c.set("user", user);
  await next();
}

// ==========================================
// Remote MCP Server (Streamable HTTP) at /mcp
// ==========================================
app.all("/mcp", (c) => handleWorkerMcpRequest(c.req.raw, c.env));

// ==========================================
// Health & Required Eval Token Contract
// ==========================================
app.get("/api/health", (c) =>
  c.json({
    status: "ok",
    runtime: "cloudflare-workers",
    service: "twiggy-genie",
    cities: KNOWN_CITIES,
    allergens: KNOWN_ALLERGENS,
    timestamp: new Date().toISOString(),
  }),
);

app.post("/api/eval/token", async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    const result = await createEvalUserAndToken(c.env, {
      diet: body.diet,
      allergens: body.allergens,
      city: body.city,
      budget: body.budget,
      default_budget: body.default_budget,
      address: body.address,
      name: body.name,
      lat: typeof body.lat === "number" ? body.lat : undefined,
      lng: typeof body.lng === "number" ? body.lng : undefined,
    });
    return c.json({ token: result.token, user: result.user }, 201);
  } catch (err) {
    return handleErr(c, err);
  }
});

// ==========================================
// Auth & Profile
// ==========================================
app.post("/api/auth/signup", async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    if (!body.email || !body.password || String(body.password).length < 6) {
      throw new AppError(400, "INVALID_INPUT", "Valid email and password (min 6 characters) are required.");
    }
    const result = await createUserAccount(c.env, {
      email: String(body.email),
      password: String(body.password),
      name: String(body.name || String(body.email).split("@")[0]),
      city: body.city,
      address: body.address,
      diet: body.diet,
      allergens: body.allergens,
      default_budget: body.default_budget ?? body.budget ?? 500,
    });
    return c.json(result, 201);
  } catch (err) {
    return handleErr(c, err);
  }
});

app.post("/api/auth/login", async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    if (!body.email || !body.password) {
      throw new AppError(400, "INVALID_INPUT", "Email and password are required.");
    }
    return c.json(await loginUser(c.env, String(body.email), String(body.password)));
  } catch (err) {
    return handleErr(c, err);
  }
});

app.get("/api/profile", requireAuth, async (c) => {
  const user = c.get("user");
  return c.json({ user, preferences: await getUserPreferencesSummary(c.env, user) });
});

app.put("/api/profile", requireAuth, async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    const updated = await updateUserProfile(c.env, c.get("user").id, {
      name: body.name,
      address: body.address,
      city: body.city,
      lat: typeof body.lat === "number" ? body.lat : undefined,
      lng: typeof body.lng === "number" ? body.lng : undefined,
      diet: body.diet,
      allergens: Array.isArray(body.allergens) ? body.allergens : undefined,
      default_budget: body.default_budget !== undefined || body.budget !== undefined ? Number(body.default_budget ?? body.budget) : undefined,
    });
    return c.json({ user: updated });
  } catch (err) {
    return handleErr(c, err);
  }
});

// ==========================================
// Suggestions, Restaurants, Menus, Dishes
// ==========================================
app.get("/api/suggestions", requireAuth, async (c) => {
  return c.json(
    await getContextualSuggestions(c.env, c.get("user"), {
      hour: numParam(c.req.query("hour")),
      weather: c.req.query("weather"),
    }),
  );
});

app.get("/api/restaurants", requireAuth, async (c) => {
  try {
    const data = await searchRestaurants(c.env, c.get("user"), {
      city: c.req.query("city"),
      cuisine: c.req.query("cuisine"),
      query: c.req.query("query"),
      min_rating: numParam(c.req.query("min_rating")),
      max_price_band: numParam(c.req.query("max_price_band")),
      max_dish_price: numParam(c.req.query("max_dish_price") ?? c.req.query("max_price")),
      max_eta_minutes: numParam(c.req.query("max_eta_minutes") ?? c.req.query("max_eta")),
      min_spice: numParam(c.req.query("min_spice")),
      max_spice: numParam(c.req.query("max_spice")),
      diet: c.req.query("diet"),
      only_open: c.req.query("only_open") === undefined ? true : c.req.query("only_open") !== "false",
      include_closed: c.req.query("include_closed") === "true",
      limit: numParam(c.req.query("limit")),
    });
    return c.json(data);
  } catch (err) {
    return handleErr(c, err);
  }
});

app.get("/api/restaurants/:id/menu", requireAuth, async (c) => {
  try {
    return c.json(
      await getMenu(c.env, c.get("user"), {
        restaurant_id: c.req.param("id")!,
        query: c.req.query("query"),
        veg_type: c.req.query("veg_type"),
        jain_friendly: c.req.query("jain_friendly") === "true" ? true : undefined,
        max_price: numParam(c.req.query("max_price")),
        min_spice: numParam(c.req.query("min_spice")),
        max_spice: numParam(c.req.query("max_spice")),
        only_safe: c.req.query("only_safe") === "true",
      }),
    );
  } catch (err) {
    return handleErr(c, err);
  }
});

app.get("/api/dishes", requireAuth, async (c) => {
  try {
    const dishes = await searchDishesAcrossCity(c.env, c.get("user"), {
      query: c.req.query("query"),
      city: c.req.query("city"),
      cuisine: c.req.query("cuisine"),
      max_price: numParam(c.req.query("max_price")),
      max_eta_minutes: numParam(c.req.query("max_eta_minutes")),
      min_spice: numParam(c.req.query("min_spice")),
      max_spice: numParam(c.req.query("max_spice")),
      only_safe: c.req.query("only_safe") !== "false",
      limit: numParam(c.req.query("limit")),
    });
    return c.json({ dishes });
  } catch (err) {
    return handleErr(c, err);
  }
});

// ==========================================
// Cart
// ==========================================
app.get("/api/cart", requireAuth, async (c) => c.json(await viewCart(c.env, c.get("user"))));

app.post("/api/cart/items", requireAuth, async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    if (!body.dish_id) throw new AppError(400, "INVALID_INPUT", "dish_id is required.");
    const result = await addToCart(c.env, c.get("user"), {
      dish_id: String(body.dish_id),
      quantity: body.quantity !== undefined ? Number(body.quantity) : 1,
      restaurant_id: body.restaurant_id ? String(body.restaurant_id) : undefined,
      special_instructions: body.special_instructions ? String(body.special_instructions) : undefined,
      replace_cart: Boolean(body.replace_cart),
    });
    return c.json(result, 201);
  } catch (err) {
    return handleErr(c, err);
  }
});

app.patch("/api/cart/items/:dishId", requireAuth, async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    return c.json({ cart: await updateCartItem(c.env, c.get("user"), c.req.param("dishId")!, Number(body.quantity)) });
  } catch (err) {
    return handleErr(c, err);
  }
});

app.delete("/api/cart", requireAuth, async (c) => c.json({ cart: await clearCart(c.env, c.get("user")) }));

// ==========================================
// Orders + Preview/Place + SSE Live Streams
// ==========================================
app.post("/api/orders/preview", requireAuth, async (c) => {
  try {
    return c.json(await previewOrder(c.env, c.get("user")));
  } catch (err) {
    return handleErr(c, err);
  }
});

app.post("/api/orders", requireAuth, async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    const order = await placeOrder(c.env, c.get("user"), {
      confirmation_id: String(body.confirmation_id ?? ""),
      confirm_high_value: Boolean(body.confirm_high_value),
      delivery_note: body.delivery_note ? String(body.delivery_note) : undefined,
    });
    return c.json(order, 201);
  } catch (err) {
    return handleErr(c, err);
  }
});

app.get("/api/orders", requireAuth, async (c) => c.json({ orders: await listUserOrders(c.env, c.get("user")) }));

app.get("/api/orders/:id", requireAuth, async (c) => {
  try {
    return c.json(await getOrderById(c.env, c.get("user"), c.req.param("id")!));
  } catch (err) {
    return handleErr(c, err);
  }
});

app.post("/api/orders/:id/cancel", requireAuth, async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    return c.json(await cancelOrder(c.env, c.get("user"), c.req.param("id")!, body.reason));
  } catch (err) {
    return handleErr(c, err);
  }
});

app.post("/api/orders/:id/advance", requireAuth, async (c) => {
  try {
    return c.json(await advanceOrderStatus(c.env, c.get("user"), c.req.param("id")!));
  } catch (err) {
    return handleErr(c, err);
  }
});

// SSE order feed for authenticated user (polls D1 elapsed-time statuses cleanly inside a Worker stream)
app.get("/api/events/orders", requireAuth, (c) => {
  const user = c.get("user");
  const env = c.env;
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      send("connected", { ok: true });
      const lastStates = new Map<string, string>();
      // Stream updates for up to 60s per SSE connection; EventSource reconnects automatically
      for (let i = 0; i < 20; i++) {
        try {
          const orders = await listUserOrders(env, user);
          for (const o of orders) {
            const key = `${o.status}:${o.eta_minutes}`;
            if (lastStates.get(o.id) !== key) {
              if (lastStates.has(o.id)) send("order_update", o);
              lastStates.set(o.id, key);
            }
          }
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          break;
        }
        await new Promise((r) => setTimeout(r, 3000));
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
});

app.get("/api/orders/:id/stream", requireAuth, async (c) => {
  const user = c.get("user");
  const orderId = c.req.param("id")!;
  const env = c.env;
  try {
    const initial = await getOrderById(env, user, orderId);
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (o: unknown) => controller.enqueue(encoder.encode(`event: order_update\ndata: ${JSON.stringify(o)}\n\n`));
        send(initial);
        let prevStatus = `${initial.status}:${initial.eta_minutes}`;
        for (let i = 0; i < 20; i++) {
          await new Promise((r) => setTimeout(r, 3000));
          try {
            const next = await getOrderById(env, user, orderId);
            const sig = `${next.status}:${next.eta_minutes}`;
            if (sig !== prevStatus) {
              send(next);
              prevStatus = sig;
            }
            if (next.status === "DELIVERED" || next.status === "CANCELLED") break;
          } catch {
            break;
          }
        }
        controller.close();
      },
    });
    return new Response(stream, {
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" },
    });
  } catch (err) {
    return handleErr(c, err);
  }
});

// ==========================================
// Group Orders (Bonus)
// ==========================================
app.post("/api/group-orders", requireAuth, async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    if (!body.restaurant_id) throw new AppError(400, "INVALID_INPUT", "restaurant_id is required.");
    return c.json(await createGroupOrder(c.env, c.get("user"), String(body.restaurant_id)), 201);
  } catch (err) {
    return handleErr(c, err);
  }
});

app.get("/api/group-orders/:code", async (c) => {
  try {
    return c.json(await getGroupOrder(c.env, c.req.param("code")!));
  } catch (err) {
    return handleErr(c, err);
  }
});

app.post("/api/group-orders/:code/items", async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    if (!body.dish_id) throw new AppError(400, "INVALID_INPUT", "dish_id is required.");
    const group = await addGroupOrderItem(
      c.env,
      c.req.param("code")!,
      String(body.member_name || "Friend"),
      String(body.dish_id),
      body.quantity !== undefined ? Number(body.quantity) : 1,
    );
    return c.json(group, 201);
  } catch (err) {
    return handleErr(c, err);
  }
});

app.get("/api/group-orders/:code/menu", async (c) => {
  try {
    const group = await getGroupOrder(c.env, c.req.param("code"));
    const guestUser: User = {
      id: "guest",
      email: "guest@twiggy.local",
      name: "Guest",
      address: "",
      city: group.city,
      lat: 0,
      lng: 0,
      diet: "nonveg",
      allergens: [],
      default_budget: 1000,
      is_eval: false,
      created_at: new Date().toISOString(),
    };
    return c.json(await getMenu(c.env, guestUser, { restaurant_id: group.restaurant_id }));
  } catch (err) {
    return handleErr(c, err);
  }
});

app.post("/api/group-orders/:code/sync", requireAuth, async (c) => {
  try {
    return c.json(await syncGroupOrderToHostCart(c.env, c.get("user"), c.req.param("code")!));
  } catch (err) {
    return handleErr(c, err);
  }
});

app.get("/api/group-orders/:code/stream", async (c) => {
  const code = c.req.param("code")!;
  const env = c.env;
  try {
    const initial = await getGroupOrder(env, code);
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        controller.enqueue(encoder.encode(`event: group_update\ndata: ${JSON.stringify(initial)}\n\n`));
        let prevLen = initial.items.length;
        for (let i = 0; i < 20; i++) {
          await new Promise((r) => setTimeout(r, 3000));
          try {
            const next = await getGroupOrder(env, code);
            if (next.items.length !== prevLen) {
              controller.enqueue(encoder.encode(`event: group_update\ndata: ${JSON.stringify(next)}\n\n`));
              prevLen = next.items.length;
            }
          } catch {
            break;
          }
        }
        controller.close();
      },
    });
    return new Response(stream, {
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" },
    });
  } catch (err) {
    return handleErr(c, err);
  }
});

// ==========================================
// Genie Agent Chat API
// ==========================================
app.get("/api/chat/history", requireAuth, async (c) => {
  const llm = resolveWorkerLlmProvider(c.env);
  return c.json({
    messages: await loadChatHistory(c.env, c.get("user").id, 50),
    llm_configured: llm !== null,
    provider: llm?.provider ?? null,
    model: llm?.model ?? null,
  });
});

app.delete("/api/chat/history", requireAuth, async (c) => {
  await clearChatHistory(c.env, c.get("user").id);
  return c.json({ ok: true });
});

app.post("/api/chat/stream", requireAuth, (c) => {
  const user = c.get("user");
  const env = c.env;
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      try {
        const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
        const message = String(body.message ?? "").trim();
        if (!message) {
          send("error", { message: "Message is required." });
          controller.close();
          return;
        }
        await runWorkerGenieTurn(env, user, message, (evt) => send(evt.type, evt.data));
      } catch (err) {
        send("error", { message: err instanceof Error ? err.message : "Genie encountered an error." });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" },
  });
});

app.post("/api/chat", requireAuth, async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    const message = String(body.message ?? "").trim();
    if (!message) throw new AppError(400, "INVALID_INPUT", "Message is required.");
    const result = await runWorkerGenieTurn(c.env, c.get("user"), message, () => {});
    return c.json(result);
  } catch (err) {
    return handleErr(c, err);
  }
});

// Fallback: serve built React SPA from ASSETS
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
