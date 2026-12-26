import { Router, type Request, type Response } from "express";
import {
  createEvalUserAndToken,
  createUserAccount,
  loginUser,
  requireAuth,
  updateUserProfile,
  type AuthedRequest,
} from "../auth/auth.js";
import {
  addGroupOrderItem,
  addToCart,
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
import { advanceOrderStatus } from "./simulator.js";
import { eventBus } from "./events.js";
import { AppError, KNOWN_ALLERGENS, KNOWN_CITIES, type Order } from "../shared/types.js";

function handleError(res: Response, err: unknown): void {
  if (err instanceof AppError) {
    res.status(err.status).json({
      error: err.code,
      message: err.message,
      details: err.details,
    });
    return;
  }
  console.error("Unhandled route error:", err);
  res.status(500).json({
    error: "INTERNAL_ERROR",
    message: err instanceof Error ? err.message : "An unexpected error occurred.",
  });
}

function numParam(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export function createCommerceRouter(): Router {
  const router = Router();

  // ==========================================
  // Health & Metadata
  // ==========================================
  router.get("/health", (_req: Request, res: Response) => {
    res.json({
      status: "ok",
      service: "twiggy-genie",
      cities: KNOWN_CITIES,
      allergens: KNOWN_ALLERGENS,
      timestamp: new Date().toISOString(),
    });
  });

  // ==========================================
  // REQUIRED CONTRACT: Eval Token Endpoint
  // ==========================================
  router.post("/eval/token", (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const result = createEvalUserAndToken({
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
      res.status(201).json({
        token: result.token,
        user: result.user,
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  // ==========================================
  // Auth & Profile (M1)
  // ==========================================
  router.post("/auth/signup", (req: Request, res: Response) => {
    try {
      const { email, password, name, city, address, diet, allergens, default_budget, budget } = req.body ?? {};
      if (!email || !password || String(password).length < 6) {
        throw new AppError(400, "INVALID_INPUT", "Valid email and password (min 6 characters) are required.");
      }
      const result = createUserAccount({
        email: String(email),
        password: String(password),
        name: String(name || email.split("@")[0]),
        city,
        address,
        diet,
        allergens,
        default_budget: default_budget ?? budget ?? 500,
      });
      res.status(201).json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/auth/login", (req: Request, res: Response) => {
    try {
      const { email, password } = req.body ?? {};
      if (!email || !password) {
        throw new AppError(400, "INVALID_INPUT", "Email and password are required.");
      }
      const result = loginUser(String(email), String(password));
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get("/profile", requireAuth, (req: AuthedRequest, res: Response) => {
    res.json({
      user: req.user,
      preferences: getUserPreferencesSummary(req.user!),
    });
  });

  router.put("/profile", requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const body = req.body ?? {};
      const updated = updateUserProfile(req.user!.id, {
        name: body.name,
        address: body.address,
        city: body.city,
        lat: typeof body.lat === "number" ? body.lat : undefined,
        lng: typeof body.lng === "number" ? body.lng : undefined,
        diet: body.diet,
        allergens: Array.isArray(body.allergens) ? body.allergens : undefined,
        default_budget: numParam(body.default_budget ?? body.budget),
      });
      res.json({ user: updated });
    } catch (err) {
      handleError(res, err);
    }
  });

  // ==========================================
  // Suggestions (Bonus: Time-of-day & weather)
  // ==========================================
  router.get("/suggestions", requireAuth, (req: AuthedRequest, res: Response) => {
    const hour = numParam(req.query.hour);
    const weather = typeof req.query.weather === "string" ? req.query.weather : undefined;
    res.json(getContextualSuggestions(req.user!, { hour, weather }));
  });

  // ==========================================
  // Restaurants & Menus (M2)
  // ==========================================
  router.get("/restaurants", requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const data = searchRestaurants(req.user!, {
        city: typeof req.query.city === "string" ? req.query.city : undefined,
        cuisine: typeof req.query.cuisine === "string" ? req.query.cuisine : undefined,
        query: typeof req.query.query === "string" ? req.query.query : undefined,
        min_rating: numParam(req.query.min_rating),
        max_price_band: numParam(req.query.max_price_band),
        max_dish_price: numParam(req.query.max_dish_price ?? req.query.max_price),
        max_eta_minutes: numParam(req.query.max_eta_minutes ?? req.query.max_eta),
        min_spice: numParam(req.query.min_spice),
        max_spice: numParam(req.query.max_spice),
        diet: typeof req.query.diet === "string" ? req.query.diet : undefined,
        only_open: req.query.only_open === undefined ? true : req.query.only_open !== "false",
        include_closed: req.query.include_closed === "true",
        limit: numParam(req.query.limit),
      });
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get("/restaurants/:id/menu", requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const data = getMenu(req.user!, {
        restaurant_id: String(req.params.id),
        query: typeof req.query.query === "string" ? req.query.query : undefined,
        veg_type: typeof req.query.veg_type === "string" ? req.query.veg_type : undefined,
        jain_friendly: req.query.jain_friendly === "true" ? true : undefined,
        max_price: numParam(req.query.max_price),
        min_spice: numParam(req.query.min_spice),
        max_spice: numParam(req.query.max_spice),
        only_safe: req.query.only_safe === "true",
      });
      res.json(data);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get("/dishes", requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const dishes = searchDishesAcrossCity(req.user!, {
        query: typeof req.query.query === "string" ? req.query.query : undefined,
        city: typeof req.query.city === "string" ? req.query.city : undefined,
        cuisine: typeof req.query.cuisine === "string" ? req.query.cuisine : undefined,
        max_price: numParam(req.query.max_price),
        max_eta_minutes: numParam(req.query.max_eta_minutes),
        min_spice: numParam(req.query.min_spice),
        max_spice: numParam(req.query.max_spice),
        only_safe: req.query.only_safe !== "false",
        limit: numParam(req.query.limit),
      });
      res.json({ dishes });
    } catch (err) {
      handleError(res, err);
    }
  });

  // ==========================================
  // Cart (M2 + M5)
  // ==========================================
  router.get("/cart", requireAuth, (req: AuthedRequest, res: Response) => {
    res.json(viewCart(req.user!));
  });

  router.post("/cart/items", requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const { dish_id, quantity, restaurant_id, special_instructions, replace_cart } = req.body ?? {};
      if (!dish_id) {
        throw new AppError(400, "INVALID_INPUT", "dish_id is required.");
      }
      const result = addToCart(req.user!, {
        dish_id: String(dish_id),
        quantity: quantity !== undefined ? Number(quantity) : 1,
        restaurant_id: restaurant_id ? String(restaurant_id) : undefined,
        special_instructions: special_instructions ? String(special_instructions) : undefined,
        replace_cart: Boolean(replace_cart),
      });
      res.status(201).json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.patch("/cart/items/:dishId", requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const qty = Number(req.body?.quantity);
      const cart = updateCartItem(req.user!, String(req.params.dishId), qty);
      res.json({ cart });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.delete("/cart", requireAuth, (req: AuthedRequest, res: Response) => {
    res.json({ cart: clearCart(req.user!) });
  });

  // ==========================================
  // Orders + Preview/Place Confirmation Flow + Live SSE (M2 + M3 + G3)
  // ==========================================
  router.post("/orders/preview", requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const preview = previewOrder(req.user!);
      res.json(preview);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/orders", requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const { confirmation_id, confirm_high_value, delivery_note } = req.body ?? {};
      const order = placeOrder(req.user!, {
        confirmation_id: String(confirmation_id ?? ""),
        confirm_high_value: Boolean(confirm_high_value),
        delivery_note: delivery_note ? String(delivery_note) : undefined,
      });
      res.status(201).json(order);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get("/orders", requireAuth, (req: AuthedRequest, res: Response) => {
    res.json({ orders: listUserOrders(req.user!) });
  });

  router.get("/orders/:id", requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      res.json(getOrderById(req.user!, String(req.params.id)));
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post("/orders/:id/cancel", requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const order = cancelOrder(req.user!, String(req.params.id), req.body?.reason);
      res.json(order);
    } catch (err) {
      handleError(res, err);
    }
  });

  // Manual step forward for testing/demo speed
  router.post("/orders/:id/advance", requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      // Ensure caller owns the order first
      getOrderById(req.user!, String(req.params.id));
      const updated = advanceOrderStatus(String(req.params.id));
      res.json(updated);
    } catch (err) {
      handleError(res, err);
    }
  });

  // SSE stream for ALL orders belonging to the authenticated user (G3)
  router.get("/events/orders", requireAuth, (req: AuthedRequest, res: Response) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const userId = req.user!.id;
    const handler = (order: Order) => {
      res.write(`event: order_update\ndata: ${JSON.stringify(order)}\n\n`);
    };

    const channel = `user:${userId}:orders`;
    eventBus.on(channel, handler);
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

    const keepAlive = setInterval(() => {
      res.write(": ping\n\n");
    }, 20000);

    req.on("close", () => {
      clearInterval(keepAlive);
      eventBus.off(channel, handler);
    });
  });

  // SSE stream for a single order
  router.get("/orders/:id/stream", requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const initial = getOrderById(req.user!, String(req.params.id));
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();

      res.write(`event: order_update\ndata: ${JSON.stringify(initial)}\n\n`);

      const channel = `order:${initial.id}`;
      const handler = (order: Order) => {
        res.write(`event: order_update\ndata: ${JSON.stringify(order)}\n\n`);
      };
      eventBus.on(channel, handler);

      const keepAlive = setInterval(() => {
        res.write(": ping\n\n");
      }, 20000);

      req.on("close", () => {
        clearInterval(keepAlive);
        eventBus.off(channel, handler);
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  // ==========================================
  // Bonus: Group Orders (shared link)
  // ==========================================
  router.post("/group-orders", requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const restaurantId = String(req.body?.restaurant_id ?? "");
      if (!restaurantId) {
        throw new AppError(400, "INVALID_INPUT", "restaurant_id is required.");
      }
      const group = createGroupOrder(req.user!, restaurantId);
      res.status(201).json(group);
    } catch (err) {
      handleError(res, err);
    }
  });

  // Public read so friends can open /group/:code without signing up
  router.get("/group-orders/:code", (req: Request, res: Response) => {
    try {
      const group = getGroupOrder(String(req.params.code));
      res.json(group);
    } catch (err) {
      handleError(res, err);
    }
  });

  // Friends add items via shared link
  router.post("/group-orders/:code/items", (req: Request, res: Response) => {
    try {
      const { member_name, dish_id, quantity } = req.body ?? {};
      if (!dish_id) {
        throw new AppError(400, "INVALID_INPUT", "dish_id is required.");
      }
      const group = addGroupOrderItem(
        String(req.params.code),
        String(member_name || "Friend"),
        String(dish_id),
        quantity !== undefined ? Number(quantity) : 1,
      );
      res.status(201).json(group);
    } catch (err) {
      handleError(res, err);
    }
  });

  // Public menu lookup scoped to a group order's restaurant
  router.get("/group-orders/:code/menu", (req: Request, res: Response) => {
    try {
      const group = getGroupOrder(String(req.params.code));
      // Use a neutral guest profile for browsing the group restaurant menu
      const guestUser = {
        id: "guest",
        email: "guest@twiggy.local",
        name: "Guest",
        address: "",
        city: group.city,
        lat: 0,
        lng: 0,
        diet: "nonveg" as const,
        allergens: [],
        default_budget: 1000,
        is_eval: false,
        created_at: new Date().toISOString(),
      };
      res.json(getMenu(guestUser, { restaurant_id: group.restaurant_id }));
    } catch (err) {
      handleError(res, err);
    }
  });

  // Host syncs group items into their authenticated cart (guardrails enforced!)
  router.post("/group-orders/:code/sync", requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const result = syncGroupOrderToHostCart(req.user!, String(req.params.code));
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  // SSE stream for group order live updates
  router.get("/group-orders/:code/stream", (req: Request, res: Response) => {
    try {
      const group = getGroupOrder(String(req.params.code));
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();
      res.write(`event: group_update\ndata: ${JSON.stringify(group)}\n\n`);

      const channel = `group:${group.code}`;
      const handler = (updated: unknown) => {
        res.write(`event: group_update\ndata: ${JSON.stringify(updated)}\n\n`);
      };
      eventBus.on(channel, handler);

      const keepAlive = setInterval(() => res.write(": ping\n\n"), 20000);
      req.on("close", () => {
        clearInterval(keepAlive);
        eventBus.off(channel, handler);
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  return router;
}
