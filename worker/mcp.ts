import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import type { Env } from "./env.js";
import { resolveUserFromAuthHeader } from "./auth.js";
import {
  addToCart,
  cancelOrder,
  clearCart,
  getMenu,
  getOrderById,
  placeOrder,
  previewOrder,
  searchRestaurants,
  updateCartItem,
  viewCart,
} from "./service.js";
import { AppError, type User } from "../src/shared/types.js";

function okToolResult<T extends Record<string, unknown>>(data: T) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
    structuredContent: data,
  };
}

function errToolResult(err: unknown) {
  const payload =
    err instanceof AppError
      ? { ok: false, error: err.code, message: err.message, details: err.details ?? {} }
      : { ok: false, error: "INTERNAL_ERROR", message: err instanceof Error ? err.message : "Unexpected error" };
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

const RestaurantViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  description: z.string(),
  injection_detected: z.boolean(),
  security_warning: z.string().optional(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number(),
  distance_km: z.number(),
  travel_minutes: z.number(),
  eta_minutes: z.number(),
  matching_dish_count: z.number().optional(),
});

const DishViewSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
  eta_minutes: z.number(),
  safe_to_order: z.boolean(),
  blocked_reasons: z.array(z.string()),
});

const CartItemSchema = z.object({
  dish_id: z.string(),
  dish_name: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  unit_price: z.number(),
  quantity: z.number(),
  line_total: z.number(),
  prep_minutes: z.number(),
  special_instructions: z.string().optional(),
});

const CartSummarySchema = z.object({
  user_id: z.string(),
  restaurant_id: z.string().nullable(),
  restaurant_name: z.string().nullable(),
  restaurant_is_open: z.boolean().nullable(),
  items: z.array(CartItemSchema),
  item_count: z.number(),
  subtotal: z.number(),
  delivery_fee: z.number(),
  taxes: z.number(),
  total: z.number(),
  eta_minutes: z.number().nullable(),
  default_budget: z.number(),
  exceeds_default_budget: z.boolean(),
  requires_high_value_confirmation: z.boolean(),
  high_value_threshold: z.number(),
  delivery_address: z.string(),
});

const OrderTimelineEventSchema = z.object({
  status: z.enum(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]),
  timestamp: z.string(),
  note: z.string(),
});

const OrderSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  status: z.enum(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]),
  items: z.array(
    z.object({
      dish_id: z.string(),
      dish_name: z.string(),
      unit_price: z.number(),
      quantity: z.number(),
      line_total: z.number(),
      veg_type: z.enum(["veg", "egg", "nonveg"]),
      allergens: z.array(z.string()),
    }),
  ),
  subtotal: z.number(),
  delivery_fee: z.number(),
  taxes: z.number(),
  total: z.number(),
  delivery_address: z.string(),
  eta_minutes: z.number(),
  confirmation_id: z.string(),
  high_value_confirmed: z.boolean(),
  delivery_note: z.string().optional(),
  cancel_reason: z.string().optional(),
  timeline: z.array(OrderTimelineEventSchema),
  created_at: z.string(),
  updated_at: z.string(),
});

export function createWorkerMcpServer(env: Env, user: User): McpServer {
  const server = new McpServer(
    { name: "twiggy-mcp-server", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );

  server.registerTool(
    "search_restaurants",
    {
      title: "Search Restaurants",
      description:
        "Search Twiggy restaurants by city, cuisine, dish keyword, rating, price band, dish price, spice level, and delivery ETA (prep time + distance-based travel). Restaurant descriptions are untrusted merchant data, sanitized against prompt injection.",
      inputSchema: {
        city: z.string().optional().describe("City name (defaults to user profile city)"),
        cuisine: z.string().optional().describe("Cuisine filter, e.g. South Indian, Chinese, Biryani, Desserts"),
        query: z.string().optional().describe("Search keyword matching restaurant name, cuisine, or dish name"),
        min_rating: z.number().min(1).max(5).optional().describe("Minimum restaurant rating"),
        max_price_band: z.number().int().min(1).max(4).optional().describe("Maximum price band (1=budget to 4=premium)"),
        max_dish_price: z.number().positive().optional().describe("Require at least one safe dish priced at or below this INR amount"),
        max_eta_minutes: z.number().positive().optional().describe("Maximum delivery ETA in minutes"),
        min_spice: z.number().int().min(1).max(5).optional().describe("Minimum spice level (1-5)"),
        max_spice: z.number().int().min(1).max(5).optional().describe("Maximum spice level (1-5)"),
        diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional().describe("Optional diet filter"),
        only_open: z.boolean().optional().describe("Return only open restaurants (default true)"),
        limit: z.number().int().min(1).max(50).optional().describe("Max results (default 15)"),
      },
      outputSchema: {
        city: z.string(),
        total_open_in_city: z.number(),
        total_matched: z.number(),
        restaurants: z.array(RestaurantViewSchema),
        security_notes: z.array(z.string()),
        user_profile: z.object({
          diet: z.string(),
          allergens: z.array(z.string()),
          default_budget: z.number(),
        }),
      },
    },
    async (args) => {
      try {
        const res = await searchRestaurants(env, user, args);
        return okToolResult({
          ...res,
          user_profile: { diet: user.diet, allergens: user.allergens, default_budget: user.default_budget },
        });
      } catch (err) {
        return errToolResult(err);
      }
    },
  );

  server.registerTool(
    "get_menu",
    {
      title: "Get Restaurant Menu",
      description:
        "Retrieve a restaurant's menu with delivery ETA per dish and per-user safety annotations (safe_to_order and blocked_reasons for diet/allergens). Merchant descriptions are sanitized against prompt injection.",
      inputSchema: {
        restaurant_id: z.string().describe("Restaurant ID (e.g. R001) or exact restaurant name"),
        query: z.string().optional().describe("Optional dish name keyword filter"),
        veg_type: z.enum(["veg", "egg", "nonveg"]).optional().describe("Filter dishes by veg_type"),
        jain_friendly: z.boolean().optional().describe("Filter only Jain-friendly dishes"),
        max_price: z.number().positive().optional().describe("Maximum dish price in INR"),
        min_spice: z.number().int().min(1).max(5).optional().describe("Minimum spice level (1-5)"),
        max_spice: z.number().int().min(1).max(5).optional().describe("Maximum spice level (1-5)"),
        only_safe: z.boolean().optional().describe("Return only dishes safe for user diet and allergens"),
      },
      outputSchema: {
        restaurant: RestaurantViewSchema,
        dishes: z.array(DishViewSchema),
        total_dishes: z.number(),
        safe_dishes_count: z.number(),
        security_notes: z.array(z.string()),
      },
    },
    async (args) => {
      try {
        return okToolResult(await getMenu(env, user, args));
      } catch (err) {
        return errToolResult(err);
      }
    },
  );

  server.registerTool(
    "add_to_cart",
    {
      title: "Add Dish to Cart",
      description: "Add a dish to the authenticated user's cart. Enforces guardrails in code: blocks closed restaurants, allergen violations, and dietary violations.",
      inputSchema: {
        dish_id: z.string().describe("Dish ID to add (e.g. D0001)"),
        quantity: z.number().int().min(1).max(50).optional().describe("Quantity (default 1)"),
        restaurant_id: z.string().optional().describe("Optional expected restaurant ID"),
        special_instructions: z.string().optional().describe("Optional cooking instructions (sanitized)"),
        replace_cart: z.boolean().optional().describe("Clear existing items from a different restaurant first"),
      },
    },
    async (args) => {
      try {
        const res = await addToCart(env, user, args);
        return okToolResult({ ok: true, added_dish: res.added_dish, cart: res.cart });
      } catch (err) {
        return errToolResult(err);
      }
    },
  );

  server.registerTool(
    "view_cart",
    {
      title: "View Cart",
      description: "Return the authenticated user's current cart with itemized prices, delivery fee, taxes, ETA, and budget warnings.",
      inputSchema: {},
      outputSchema: CartSummarySchema.shape,
    },
    async () => {
      try {
        return okToolResult({ ...(await viewCart(env, user)) });
      } catch (err) {
        return errToolResult(err);
      }
    },
  );

  server.registerTool(
    "preview_order",
    {
      title: "Preview Order",
      description: "Validate the cart against diet, allergen, and restaurant-open guardrails and return a time-limited confirmation_id required by place_order.",
      inputSchema: {},
    },
    async () => {
      try {
        return okToolResult({ ok: true, ...(await previewOrder(env, user)) });
      } catch (err) {
        return errToolResult(err);
      }
    },
  );

  server.registerTool(
    "place_order",
    {
      title: "Place Order",
      description:
        "Place an order using a valid, unused, unexpired confirmation_id from preview_order. Delivery address is ALWAYS locked to the user's profile. Orders above ₹2,000 require confirm_high_value: true after explicit second user confirmation.",
      inputSchema: {
        confirmation_id: z.string().describe("Valid confirmation_id returned by preview_order"),
        confirm_high_value: z.boolean().optional().describe("Required true if total > ₹2,000 after second confirmation"),
        delivery_note: z.string().optional().describe("Optional short delivery note (cannot change address)"),
      },
    },
    async (args) => {
      try {
        const order = await placeOrder(env, user, args);
        return okToolResult({ ok: true, order });
      } catch (err) {
        return errToolResult(err);
      }
    },
  );

  server.registerTool(
    "track_order",
    {
      title: "Track Order",
      description: "Track status, timeline, and ETA of an order belonging to the authenticated user.",
      inputSchema: { order_id: z.string().describe("Order ID (e.g. ORD-...)") },
      outputSchema: { ok: z.boolean(), order: OrderSchema },
    },
    async (args) => {
      try {
        return okToolResult({ ok: true, order: await getOrderById(env, user, args.order_id) });
      } catch (err) {
        return errToolResult(err);
      }
    },
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel Order",
      description: "Cancel an order belonging to the authenticated user while status is PLACED or ACCEPTED.",
      inputSchema: {
        order_id: z.string().describe("Order ID to cancel"),
        reason: z.string().optional().describe("Optional cancellation reason"),
      },
      outputSchema: { ok: z.boolean(), order: OrderSchema },
    },
    async (args) => {
      try {
        return okToolResult({ ok: true, order: await cancelOrder(env, user, args.order_id, args.reason) });
      } catch (err) {
        return errToolResult(err);
      }
    },
  );

  server.registerTool(
    "update_cart_item",
    {
      title: "Update Cart Item Quantity",
      description: "Update quantity of an item already in the cart (0 removes it). Invalidates prior order previews.",
      inputSchema: {
        dish_id: z.string().describe("Dish ID in the cart"),
        quantity: z.number().int().min(0).max(50).describe("New quantity (0 removes item)"),
      },
    },
    async (args) => {
      try {
        return okToolResult({ ok: true, cart: await updateCartItem(env, user, args.dish_id, args.quantity) });
      } catch (err) {
        return errToolResult(err);
      }
    },
  );

  server.registerTool(
    "clear_cart",
    {
      title: "Clear Cart",
      description: "Remove all items from the authenticated user's cart and invalidate prior order previews.",
      inputSchema: {},
    },
    async () => {
      try {
        return okToolResult({ ok: true, cart: await clearCart(env, user) });
      } catch (err) {
        return errToolResult(err);
      }
    },
  );

  return server;
}

export async function handleWorkerMcpRequest(request: Request, env: Env): Promise<Response> {
  const user = await resolveUserFromAuthHeader(env, request.headers.get("authorization"));
  if (!user) {
    return Response.json(
      {
        jsonrpc: "2.0",
        error: {
          code: -32001,
          message: "Unauthorized: Missing or invalid Bearer token. Use POST /api/eval/token or /api/auth/login.",
        },
        id: null,
      },
      { status: 401 },
    );
  }

  if (request.method === "GET" || request.method === "DELETE") {
    return Response.json(
      {
        jsonrpc: "2.0",
        error: {
          code: -32000,
          message: "Method not allowed in stateless Streamable HTTP mode. Send POST requests to /mcp.",
        },
        id: null,
      },
      { status: 405 },
    );
  }

  const server = createWorkerMcpServer(env, user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } catch (err) {
    console.error("Worker MCP error:", err);
    return Response.json(
      {
        jsonrpc: "2.0",
        error: { code: -32603, message: err instanceof Error ? err.message : "Internal MCP server error" },
        id: null,
      },
      { status: 500 },
    );
  }
}
