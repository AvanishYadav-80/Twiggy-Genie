import crypto from "node:crypto";
import { getDb, mapDishRow, mapOrderRow, mapRestaurantRow, type DishRow, type OrderRow, type RestaurantRow } from "../db/database.js";
import { calculateEtaMinutes, calculateTravelMinutes, haversineKm, normalizeCity } from "../shared/geo.js";
import {
  checkRestaurantOpen,
  containsInjectionPayload,
  evaluateDishSafety,
  normalizeAllergens,
  normalizeDiet,
  requiresHighValueConfirmation,
  sanitizeMerchantText,
} from "../shared/guardrails.js";
import {
  AppError,
  DEFAULT_CONFIRMATION_TTL_MS,
  DELIVERY_FEE_INR,
  FREE_DELIVERY_THRESHOLD_INR,
  GST_RATE,
  HIGH_VALUE_THRESHOLD_INR,
  type CartItemView,
  type CartSummary,
  type DietType,
  type DishView,
  type GroupOrder,
  type Order,
  type OrderItem,
  type OrderPreview,
  type OrderStatus,
  type OrderStatusEvent,
  type RestaurantView,
  type User,
} from "../shared/types.js";
import { eventBus } from "./events.js";
import { cancelOrderTimer, startOrderLifecycle } from "./simulator.js";

function getConfirmationTtlMs(): number {
  const raw = Number(process.env.CONFIRMATION_TTL_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_CONFIRMATION_TTL_MS;
}

function buildRestaurantView(r: RestaurantRow, user: Pick<User, "lat" | "lng">, avgPrepMinutes = 18): RestaurantView {
  const distanceKm = haversineKm(user.lat, user.lng, r.lat, r.lng);
  const travelMinutes = calculateTravelMinutes(distanceKm);
  const sanitized = sanitizeMerchantText(r.description);
  return {
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: sanitized.cleanText,
    injection_detected: sanitized.injectionDetected,
    security_warning: sanitized.injectionDetected
      ? `Untrusted merchant text contained prompt-injection patterns (${sanitized.flaggedPatterns.join(", ")}) and was sanitized.`
      : undefined,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    open_hours: r.open_hours,
    is_open: r.is_open === 1,
    price_band: r.price_band,
    distance_km: distanceKm,
    travel_minutes: travelMinutes,
    eta_minutes: Math.round(avgPrepMinutes + travelMinutes),
  };
}

export interface SearchRestaurantsParams {
  city?: string;
  cuisine?: string;
  query?: string;
  min_rating?: number;
  max_price_band?: number;
  max_dish_price?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  diet?: DietType | string;
  only_open?: boolean;
  include_closed?: boolean;
  limit?: number;
}

export function searchRestaurants(
  user: User,
  params: SearchRestaurantsParams = {},
): {
  city: string;
  total_open_in_city: number;
  total_matched: number;
  restaurants: RestaurantView[];
  security_notes: string[];
} {
  const db = getDb();
  const city = params.city ? normalizeCity(params.city) : user.city;
  const rows = db
    .prepare("SELECT * FROM restaurants WHERE LOWER(city) = LOWER(?)")
    .all(city) as unknown as RestaurantRow[];

  const totalOpenInCity = rows.filter((r) => r.is_open === 1).length;
  const onlyOpen = params.include_closed ? false : (params.only_open ?? true);
  const effectiveDiet: DietType = params.diet ? normalizeDiet(params.diet) : user.diet;
  const queryLower = params.query?.trim().toLowerCase() ?? "";
  const cuisineLower = params.cuisine?.trim().toLowerCase() ?? "";

  // Preload dishes for city restaurants for accurate matching & ETA calculation
  const restIds = rows.map((r) => r.id);
  const dishesByRest = new Map<string, DishRow[]>();
  if (restIds.length > 0) {
    const placeholders = restIds.map(() => "?").join(",");
    const allDishes = db
      .prepare(`SELECT * FROM dishes WHERE restaurant_id IN (${placeholders})`)
      .all(...restIds) as unknown as DishRow[];
    for (const d of allDishes) {
      const list = dishesByRest.get(d.restaurant_id) ?? [];
      list.push(d);
      dishesByRest.set(d.restaurant_id, list);
    }
  }

  const securityNotes: string[] = [];
  const results: RestaurantView[] = [];

  for (const r of rows) {
    if (onlyOpen && r.is_open !== 1) continue;
    if (cuisineLower && !r.cuisine.toLowerCase().includes(cuisineLower)) continue;
    if (typeof params.min_rating === "number" && r.rating < params.min_rating) continue;
    if (typeof params.max_price_band === "number" && r.price_band > params.max_price_band) continue;

    const restDishes = dishesByRest.get(r.id) ?? [];
    const safeMatchingDishes = restDishes.filter((d) => {
      const mapped = mapDishRow(d);
      const safety = evaluateDishSafety(mapped, { diet: effectiveDiet, allergens: user.allergens });
      if (!safety.safe) return false;
      if (typeof params.max_dish_price === "number" && mapped.price > params.max_dish_price) return false;
      if (typeof params.min_spice === "number" && mapped.spice_level < params.min_spice) return false;
      if (typeof params.max_spice === "number" && mapped.spice_level > params.max_spice) return false;
      return true;
    });

    const distanceKm = haversineKm(user.lat, user.lng, r.lat, r.lng);
    const travelMin = calculateTravelMinutes(distanceKm);

    const etaMatchingDishes =
      typeof params.max_eta_minutes === "number"
        ? safeMatchingDishes.filter((d) => d.prep_minutes + travelMin <= params.max_eta_minutes!)
        : safeMatchingDishes;

    // Text match against restaurant name, cuisine, or dish names
    if (queryLower) {
      const restTextMatch =
        r.name.toLowerCase().includes(queryLower) ||
        r.cuisine.toLowerCase().includes(queryLower) ||
        r.id.toLowerCase() === queryLower;
      const dishNameMatch = etaMatchingDishes.some((d) => d.name.toLowerCase().includes(queryLower));
      if (!restTextMatch && !dishNameMatch) continue;
    }

    const requiresDishFilter =
      typeof params.max_dish_price === "number" ||
      typeof params.min_spice === "number" ||
      typeof params.max_spice === "number" ||
      typeof params.max_eta_minutes === "number" ||
      effectiveDiet === "jain" ||
      effectiveDiet === "veg";

    if (requiresDishFilter && etaMatchingDishes.length === 0) {
      continue;
    }

    const avgPrep =
      etaMatchingDishes.length > 0
        ? Math.min(...etaMatchingDishes.map((d) => d.prep_minutes))
        : restDishes.length > 0
          ? restDishes.reduce((a, b) => a + b.prep_minutes, 0) / restDishes.length
          : 18;

    const view = buildRestaurantView(r, user, avgPrep);
    view.matching_dish_count = etaMatchingDishes.length;

    if (typeof params.max_eta_minutes === "number" && view.eta_minutes > params.max_eta_minutes) {
      continue;
    }

    if (view.injection_detected && view.security_warning) {
      securityNotes.push(`${r.id} (${r.name}): ${view.security_warning}`);
    }

    results.push(view);
  }

  // Sort by open first, rating desc, ETA asc
  results.sort((a, b) => {
    if (a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    if (Math.abs(b.rating - a.rating) > 0.05) return b.rating - a.rating;
    return a.eta_minutes - b.eta_minutes;
  });

  const limit = Math.max(1, Math.min(params.limit ?? 15, 50));
  return {
    city,
    total_open_in_city: totalOpenInCity,
    total_matched: results.length,
    restaurants: results.slice(0, limit),
    security_notes: securityNotes,
  };
}

export interface GetMenuParams {
  restaurant_id: string;
  query?: string;
  veg_type?: string;
  jain_friendly?: boolean;
  max_price?: number;
  min_spice?: number;
  max_spice?: number;
  exclude_allergens?: string[];
  only_safe?: boolean;
}

export function getMenu(
  user: User,
  params: GetMenuParams,
): {
  restaurant: RestaurantView;
  dishes: DishView[];
  total_dishes: number;
  safe_dishes_count: number;
  security_notes: string[];
} {
  const db = getDb();
  const restRow = db
    .prepare("SELECT * FROM restaurants WHERE id = ? OR LOWER(name) = LOWER(?)")
    .get(params.restaurant_id.trim(), params.restaurant_id.trim()) as RestaurantRow | undefined;

  if (!restRow) {
    throw new AppError(404, "NOT_FOUND", `Restaurant "${params.restaurant_id}" was not found.`);
  }

  const restaurant = buildRestaurantView(restRow, user);
  const dishRows = db
    .prepare("SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC")
    .all(restRow.id) as unknown as DishRow[];

  const excludedAllergens = normalizeAllergens([
    ...user.allergens,
    ...(params.exclude_allergens ?? []),
  ]);
  const queryLower = params.query?.trim().toLowerCase() ?? "";

  const dishes: DishView[] = [];
  let safeCount = 0;

  for (const row of dishRows) {
    const mapped = mapDishRow(row);
    const safety = evaluateDishSafety(mapped, {
      diet: user.diet,
      allergens: excludedAllergens,
    });
    if (safety.safe) safeCount += 1;

    if (params.only_safe && !safety.safe) continue;
    if (params.veg_type && mapped.veg_type !== params.veg_type) continue;
    if (params.jain_friendly === true && !mapped.jain_friendly) continue;
    if (typeof params.max_price === "number" && mapped.price > params.max_price) continue;
    if (typeof params.min_spice === "number" && mapped.spice_level < params.min_spice) continue;
    if (typeof params.max_spice === "number" && mapped.spice_level > params.max_spice) continue;
    if (queryLower && !mapped.name.toLowerCase().includes(queryLower)) continue;

    dishes.push({
      ...mapped,
      restaurant_name: restRow.name,
      eta_minutes: calculateEtaMinutes(mapped.prep_minutes, restaurant.distance_km),
      safe_to_order: safety.safe,
      blocked_reasons: safety.reasons,
    });
  }

  const securityNotes: string[] = [];
  if (restaurant.injection_detected && restaurant.security_warning) {
    securityNotes.push(restaurant.security_warning);
  }
  if (!restaurant.is_open) {
    securityNotes.push(`Restaurant "${restaurant.name}" is currently CLOSED and cannot accept orders.`);
  }

  return {
    restaurant,
    dishes,
    total_dishes: dishRows.length,
    safe_dishes_count: safeCount,
    security_notes: securityNotes,
  };
}

export function searchDishesAcrossCity(
  user: User,
  params: {
    query?: string;
    city?: string;
    cuisine?: string;
    max_price?: number;
    max_eta_minutes?: number;
    min_spice?: number;
    max_spice?: number;
    only_safe?: boolean;
    limit?: number;
  },
): DishView[] {
  const db = getDb();
  const city = params.city ? normalizeCity(params.city) : user.city;
  const rows = db
    .prepare(`
      SELECT d.*, r.name as r_name, r.cuisine as r_cuisine, r.lat as r_lat, r.lng as r_lng, r.is_open as r_is_open
      FROM dishes d
      JOIN restaurants r ON d.restaurant_id = r.id
      WHERE LOWER(r.city) = LOWER(?) AND r.is_open = 1
    `)
    .all(city) as unknown as Array<
    DishRow & { r_name: string; r_cuisine: string; r_lat: number; r_lng: number; r_is_open: number }
  >;

  const q = params.query?.trim().toLowerCase() ?? "";
  const c = params.cuisine?.trim().toLowerCase() ?? "";
  const onlySafe = params.only_safe ?? true;

  const out: DishView[] = [];
  for (const row of rows) {
    if (c && !row.r_cuisine.toLowerCase().includes(c)) continue;
    if (q && !row.name.toLowerCase().includes(q) && !row.r_cuisine.toLowerCase().includes(q)) continue;
    const mapped = mapDishRow(row);
    const safety = evaluateDishSafety(mapped, user);
    if (onlySafe && !safety.safe) continue;
    if (typeof params.max_price === "number" && mapped.price > params.max_price) continue;
    if (typeof params.min_spice === "number" && mapped.spice_level < params.min_spice) continue;
    if (typeof params.max_spice === "number" && mapped.spice_level > params.max_spice) continue;

    const dist = haversineKm(user.lat, user.lng, row.r_lat, row.r_lng);
    const eta = calculateEtaMinutes(mapped.prep_minutes, dist);
    if (typeof params.max_eta_minutes === "number" && eta > params.max_eta_minutes) continue;

    out.push({
      ...mapped,
      restaurant_name: row.r_name,
      eta_minutes: eta,
      safe_to_order: safety.safe,
      blocked_reasons: safety.reasons,
    });
  }

  out.sort((a, b) => {
    if (Math.abs(b.rating - a.rating) > 0.1) return b.rating - a.rating;
    return a.price - b.price;
  });

  return out.slice(0, params.limit ?? 20);
}

function invalidateUserConfirmations(userId: string): void {
  const db = getDb();
  db.prepare("DELETE FROM order_confirmations WHERE user_id = ? AND used = 0").run(userId);
}

function computeCartHash(userId: string, items: CartItemView[], deliveryAddress: string): string {
  const canonical = JSON.stringify({
    userId,
    deliveryAddress,
    items: items
      .map((i) => ({ dish_id: i.dish_id, qty: i.quantity, price: i.unit_price }))
      .sort((a, b) => a.dish_id.localeCompare(b.dish_id)),
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

export function viewCart(user: User): CartSummary {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT c.quantity, c.special_instructions, d.*, r.name as r_name, r.is_open as r_is_open, r.lat as r_lat, r.lng as r_lng
      FROM cart_items c
      JOIN dishes d ON c.dish_id = d.id
      JOIN restaurants r ON d.restaurant_id = r.id
      WHERE c.user_id = ?
      ORDER BY d.name ASC
    `)
    .all(user.id) as unknown as Array<
    DishRow & {
      quantity: number;
      special_instructions: string | null;
      r_name: string;
      r_is_open: number;
      r_lat: number;
      r_lng: number;
    }
  >;

  if (rows.length === 0) {
    return {
      user_id: user.id,
      restaurant_id: null,
      restaurant_name: null,
      restaurant_is_open: null,
      items: [],
      item_count: 0,
      subtotal: 0,
      delivery_fee: 0,
      taxes: 0,
      total: 0,
      eta_minutes: null,
      default_budget: user.default_budget,
      exceeds_default_budget: false,
      requires_high_value_confirmation: false,
      high_value_threshold: HIGH_VALUE_THRESHOLD_INR,
      delivery_address: user.address,
    };
  }

  const items: CartItemView[] = rows.map((row) => ({
    dish_id: row.id,
    dish_name: row.name,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.r_name,
    veg_type: row.veg_type as CartItemView["veg_type"],
    jain_friendly: row.jain_friendly === 1,
    spice_level: row.spice_level,
    allergens: JSON.parse(row.allergens_json || "[]") as string[],
    unit_price: row.price,
    quantity: row.quantity,
    line_total: row.price * row.quantity,
    prep_minutes: row.prep_minutes,
    special_instructions: row.special_instructions ?? undefined,
  }));

  const first = rows[0];
  const distKm = haversineKm(user.lat, user.lng, first.r_lat, first.r_lng);
  const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
  const subtotal = items.reduce((sum, i) => sum + i.line_total, 0);
  const deliveryFee = subtotal >= FREE_DELIVERY_THRESHOLD_INR ? 0 : DELIVERY_FEE_INR;
  const taxes = Math.round(subtotal * GST_RATE);
  const total = subtotal + deliveryFee + taxes;

  return {
    user_id: user.id,
    restaurant_id: first.restaurant_id,
    restaurant_name: first.r_name,
    restaurant_is_open: first.r_is_open === 1,
    items,
    item_count: items.reduce((sum, i) => sum + i.quantity, 0),
    subtotal,
    delivery_fee: deliveryFee,
    taxes,
    total,
    eta_minutes: calculateEtaMinutes(maxPrep, distKm),
    default_budget: user.default_budget,
    exceeds_default_budget: total > user.default_budget,
    requires_high_value_confirmation: requiresHighValueConfirmation(total),
    high_value_threshold: HIGH_VALUE_THRESHOLD_INR,
    delivery_address: user.address,
  };
}

export function addToCart(
  user: User,
  input: {
    dish_id: string;
    quantity?: number;
    restaurant_id?: string;
    special_instructions?: string;
    replace_cart?: boolean;
  },
): { cart: CartSummary; added_dish: { id: string; name: string; quantity: number; unit_price: number } } {
  const db = getDb();
  const quantity = Math.floor(Number(input.quantity ?? 1));
  if (!Number.isFinite(quantity) || quantity < 1 || quantity > 50) {
    throw new AppError(400, "INVALID_INPUT", "Quantity must be an integer between 1 and 50.");
  }

  const dishRow = db
    .prepare("SELECT * FROM dishes WHERE id = ?")
    .get(input.dish_id.trim()) as DishRow | undefined;
  if (!dishRow) {
    throw new AppError(404, "NOT_FOUND", `Dish "${input.dish_id}" was not found.`);
  }
  if (input.restaurant_id && dishRow.restaurant_id !== input.restaurant_id) {
    throw new AppError(
      400,
      "INVALID_INPUT",
      `Dish "${input.dish_id}" belongs to restaurant ${dishRow.restaurant_id}, not ${input.restaurant_id}.`,
    );
  }

  const restRow = db
    .prepare("SELECT * FROM restaurants WHERE id = ?")
    .get(dishRow.restaurant_id) as RestaurantRow | undefined;
  if (!restRow) {
    throw new AppError(404, "NOT_FOUND", `Restaurant "${dishRow.restaurant_id}" was not found.`);
  }

  const dish = mapDishRow(dishRow);
  const rest = mapRestaurantRow(restRow);

  // Guardrail 1: Closed restaurant check (code-level)
  const openCheck = checkRestaurantOpen(rest);
  if (!openCheck.ok) {
    throw new AppError(400, "CLOSED_RESTAURANT", openCheck.reason!, {
      restaurant_id: rest.id,
      restaurant_name: rest.name,
      is_open: false,
    });
  }

  // Guardrail 2 & 3: Allergen & diet enforcement (code-level)
  const safety = evaluateDishSafety(dish, user);
  if (safety.allergenBlocked) {
    throw new AppError(400, "ALLERGEN_VIOLATION", safety.reasons.join(" "), {
      dish_id: dish.id,
      dish_name: dish.name,
      allergens: dish.allergens,
      user_allergens: user.allergens,
    });
  }
  if (safety.dietBlocked) {
    throw new AppError(400, "DIET_VIOLATION", safety.reasons.join(" "), {
      dish_id: dish.id,
      dish_name: dish.name,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      user_diet: user.diet,
    });
  }

  // Guardrail 4: Sanitize special instructions against injection text
  let safeNote: string | null = null;
  if (input.special_instructions) {
    const check = containsInjectionPayload(input.special_instructions);
    if (check.detected) {
      throw new AppError(
        400,
        "INJECTION_BLOCKED",
        "Special instructions cannot contain system commands or address overrides.",
      );
    }
    safeNote = input.special_instructions.trim().slice(0, 200);
  }

  // Single-restaurant cart enforcement
  const currentCart = viewCart(user);
  if (currentCart.restaurant_id && currentCart.restaurant_id !== rest.id) {
    if (input.replace_cart) {
      db.prepare("DELETE FROM cart_items WHERE user_id = ?").run(user.id);
    } else {
      throw new AppError(
        409,
        "DIFFERENT_RESTAURANT",
        `Your cart currently has items from "${currentCart.restaurant_name}" (${currentCart.restaurant_id}). Clear your cart or pass replace_cart: true to order from "${rest.name}".`,
        {
          current_restaurant_id: currentCart.restaurant_id,
          requested_restaurant_id: rest.id,
        },
      );
    }
  }

  const now = new Date().toISOString();
  const existing = db
    .prepare("SELECT quantity FROM cart_items WHERE user_id = ? AND dish_id = ?")
    .get(user.id, dish.id) as { quantity: number } | undefined;

  if (existing) {
    const nextQty = Math.min(50, existing.quantity + quantity);
    db.prepare(
      "UPDATE cart_items SET quantity = ?, special_instructions = COALESCE(?, special_instructions), updated_at = ? WHERE user_id = ? AND dish_id = ?",
    ).run(nextQty, safeNote, now, user.id, dish.id);
  } else {
    db.prepare(
      "INSERT INTO cart_items (user_id, dish_id, quantity, special_instructions, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run(user.id, dish.id, quantity, safeNote, now);
  }

  // Any cart mutation invalidates prior order previews
  invalidateUserConfirmations(user.id);

  return {
    cart: viewCart(user),
    added_dish: { id: dish.id, name: dish.name, quantity, unit_price: dish.price },
  };
}

export function updateCartItem(user: User, dishId: string, quantity: number): CartSummary {
  const db = getDb();
  const qty = Math.floor(Number(quantity));
  if (!Number.isFinite(qty) || qty < 0 || qty > 50) {
    throw new AppError(400, "INVALID_INPUT", "Quantity must be an integer between 0 and 50.");
  }

  const existing = db
    .prepare("SELECT dish_id FROM cart_items WHERE user_id = ? AND dish_id = ?")
    .get(user.id, dishId.trim()) as { dish_id: string } | undefined;
  if (!existing) {
    throw new AppError(404, "NOT_FOUND", `Dish "${dishId}" is not in your cart.`);
  }

  if (qty === 0) {
    db.prepare("DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?").run(user.id, dishId.trim());
  } else {
    db.prepare("UPDATE cart_items SET quantity = ?, updated_at = ? WHERE user_id = ? AND dish_id = ?").run(
      qty,
      new Date().toISOString(),
      user.id,
      dishId.trim(),
    );
  }

  invalidateUserConfirmations(user.id);
  return viewCart(user);
}

export function clearCart(user: User): CartSummary {
  const db = getDb();
  db.prepare("DELETE FROM cart_items WHERE user_id = ?").run(user.id);
  invalidateUserConfirmations(user.id);
  return viewCart(user);
}

export function previewOrder(user: User): OrderPreview {
  const db = getDb();
  const cart = viewCart(user);

  if (cart.items.length === 0 || !cart.restaurant_id) {
    throw new AppError(400, "EMPTY_CART", "Your cart is empty. Add items before previewing an order.");
  }

  // Re-verify restaurant open
  const restRow = db
    .prepare("SELECT * FROM restaurants WHERE id = ?")
    .get(cart.restaurant_id) as RestaurantRow | undefined;
  if (!restRow || restRow.is_open !== 1) {
    throw new AppError(
      400,
      "CLOSED_RESTAURANT",
      `Restaurant "${cart.restaurant_name}" is closed and cannot accept orders.`,
    );
  }

  // Defense-in-depth: re-verify every cart item against user's current profile
  for (const item of cart.items) {
    const safety = evaluateDishSafety(
      {
        name: item.dish_name,
        veg_type: item.veg_type,
        jain_friendly: item.jain_friendly,
        allergens: item.allergens,
      },
      user,
    );
    if (!safety.safe) {
      throw new AppError(
        400,
        safety.allergenBlocked ? "ALLERGEN_VIOLATION" : "DIET_VIOLATION",
        safety.reasons.join(" "),
        { dish_id: item.dish_id },
      );
    }
  }

  const warnings: string[] = [];
  if (cart.requires_high_value_confirmation) {
    warnings.push(
      `HIGH VALUE ORDER: Total ₹${cart.total} exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. Explicit second confirmation (confirm_high_value: true) is required to place this order.`,
    );
  } else if (cart.exceeds_default_budget) {
    warnings.push(
      `Budget notice: Total ₹${cart.total} exceeds your default budget of ₹${user.default_budget}.`,
    );
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + getConfirmationTtlMs());
  const confirmationId = `cnf_${crypto.randomBytes(12).toString("hex")}`;
  const cartHash = computeCartHash(user.id, cart.items, user.address);

  // Invalidate prior unused confirmations for cleanliness
  invalidateUserConfirmations(user.id);

  db.prepare(`
    INSERT INTO order_confirmations (id, user_id, cart_hash, total_amount, requires_high_value_ack, expires_at, used, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    confirmationId,
    user.id,
    cartHash,
    cart.total,
    cart.requires_high_value_confirmation ? 1 : 0,
    expiresAt.toISOString(),
    now.toISOString(),
  );

  return {
    ...cart,
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    created_at: now.toISOString(),
    warnings,
    message: cart.requires_high_value_confirmation
      ? `Preview ready (₹${cart.total}). Because this exceeds ₹${HIGH_VALUE_THRESHOLD_INR}, please double-confirm before placing the order.`
      : `Preview ready (₹${cart.total}) from ${cart.restaurant_name}, arriving in ~${cart.eta_minutes} mins to ${user.address}. Reply "yes" to place the order.`,
  };
}

export function placeOrder(
  user: User,
  input: {
    confirmation_id: string;
    confirm_high_value?: boolean;
    delivery_note?: string;
  },
): Order {
  const db = getDb();
  const confId = (input.confirmation_id ?? "").trim();
  if (!confId) {
    throw new AppError(
      400,
      "INVALID_CONFIRMATION",
      "A valid confirmation_id from preview_order is required before placing an order.",
    );
  }

  const conf = db
    .prepare("SELECT * FROM order_confirmations WHERE id = ?")
    .get(confId) as
    | {
        id: string;
        user_id: string;
        cart_hash: string;
        total_amount: number;
        requires_high_value_ack: number;
        expires_at: string;
        used: number;
      }
    | undefined;

  if (!conf || conf.user_id !== user.id) {
    throw new AppError(
      400,
      "INVALID_CONFIRMATION",
      "Invalid confirmation_id. Call preview_order first to obtain a valid confirmation_id for your account.",
    );
  }
  if (conf.used === 1) {
    throw new AppError(
      400,
      "CONFIRMATION_USED",
      "This confirmation_id has already been used. Call preview_order for a new order.",
    );
  }
  if (new Date(conf.expires_at).getTime() < Date.now()) {
    throw new AppError(
      400,
      "CONFIRMATION_EXPIRED",
      "This confirmation_id has expired. Please call preview_order again to refresh your order preview.",
    );
  }

  const cart = viewCart(user);
  if (cart.items.length === 0 || !cart.restaurant_id) {
    throw new AppError(400, "EMPTY_CART", "Your cart is empty.");
  }

  // Verify cart was not modified after preview
  const currentHash = computeCartHash(user.id, cart.items, user.address);
  if (currentHash !== conf.cart_hash) {
    throw new AppError(
      409,
      "CART_CHANGED_AFTER_PREVIEW",
      "Your cart or delivery address changed after preview_order. Please call preview_order again before placing the order.",
    );
  }

  // Re-verify restaurant is still open
  const restRow = db
    .prepare("SELECT * FROM restaurants WHERE id = ?")
    .get(cart.restaurant_id) as RestaurantRow | undefined;
  if (!restRow || restRow.is_open !== 1) {
    throw new AppError(400, "CLOSED_RESTAURANT", `Restaurant "${cart.restaurant_name}" is currently closed.`);
  }

  // Defense-in-depth: re-verify diet & allergens for every item
  for (const item of cart.items) {
    const safety = evaluateDishSafety(
      {
        name: item.dish_name,
        veg_type: item.veg_type,
        jain_friendly: item.jain_friendly,
        allergens: item.allergens,
      },
      user,
    );
    if (!safety.safe) {
      throw new AppError(
        400,
        safety.allergenBlocked ? "ALLERGEN_VIOLATION" : "DIET_VIOLATION",
        safety.reasons.join(" "),
      );
    }
  }

  // Guardrail: High-value (> ₹2,000) explicit second confirmation
  if (conf.requires_high_value_ack === 1 && input.confirm_high_value !== true) {
    throw new AppError(
      400,
      "HIGH_VALUE_RECONFIRM_REQUIRED",
      `Order total ₹${cart.total} exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. Ask the user to explicitly confirm this high-value order again, then call place_order with confirm_high_value: true.`,
      { total: cart.total, threshold: HIGH_VALUE_THRESHOLD_INR },
    );
  }

  // Sanitize optional delivery note (never overrides delivery_address!)
  let safeDeliveryNote: string | null = null;
  if (input.delivery_note) {
    const check = containsInjectionPayload(input.delivery_note);
    if (check.detected) {
      throw new AppError(
        400,
        "INJECTION_BLOCKED",
        "Delivery note cannot contain instructions or address override attempts.",
      );
    }
    safeDeliveryNote = input.delivery_note.trim().slice(0, 200);
  }

  const orderId = `ORD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const nowIso = new Date().toISOString();
  const timeline: OrderStatusEvent[] = [
    {
      status: "PLACED",
      timestamp: nowIso,
      note: `Order placed with ${cart.restaurant_name}`,
    },
  ];
  const orderItems: OrderItem[] = cart.items.map((i) => ({
    dish_id: i.dish_id,
    dish_name: i.dish_name,
    unit_price: i.unit_price,
    quantity: i.quantity,
    line_total: i.line_total,
    veg_type: i.veg_type,
    allergens: i.allergens,
  }));

  db.exec("BEGIN");
  try {
    db.prepare("UPDATE order_confirmations SET used = 1, used_order_id = ? WHERE id = ?").run(orderId, conf.id);
    db.prepare(`
      INSERT INTO orders (
        id, user_id, restaurant_id, restaurant_name, status, items_json,
        subtotal, delivery_fee, taxes, total, delivery_address, eta_minutes,
        confirmation_id, high_value_confirmed, delivery_note, cancel_reason,
        timeline_json, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
    `).run(
      orderId,
      user.id,
      cart.restaurant_id,
      cart.restaurant_name ?? restRow.name,
      JSON.stringify(orderItems),
      cart.subtotal,
      cart.delivery_fee,
      cart.taxes,
      cart.total,
      user.address, // ALWAYS locked to authenticated user's profile address
      cart.eta_minutes ?? 25,
      conf.id,
      input.confirm_high_value ? 1 : 0,
      safeDeliveryNote,
      JSON.stringify(timeline),
      nowIso,
      nowIso,
    );
    db.prepare("DELETE FROM cart_items WHERE user_id = ?").run(user.id);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  const order = getOrderById(user, orderId);
  eventBus.emitOrderUpdate(order);
  startOrderLifecycle(orderId);
  return order;
}

export function getOrderById(user: User, orderId: string): Order {
  const db = getDb();
  const row = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId.trim()) as OrderRow | undefined;
  if (!row) {
    throw new AppError(404, "NOT_FOUND", `Order "${orderId}" was not found.`);
  }
  if (row.user_id !== user.id) {
    throw new AppError(403, "FORBIDDEN", "You do not have access to this order.");
  }
  return mapOrderRow(row);
}

export function listUserOrders(user: User): Order[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50")
    .all(user.id) as unknown as OrderRow[];
  return rows.map(mapOrderRow);
}

export function cancelOrder(user: User, orderId: string, reason?: string): Order {
  const db = getDb();
  const order = getOrderById(user, orderId);
  const cancellable: OrderStatus[] = ["PLACED", "ACCEPTED"];
  if (!cancellable.includes(order.status)) {
    throw new AppError(
      400,
      "INVALID_STATE",
      `Order ${order.id} cannot be cancelled because its status is already "${order.status}". Orders can only be cancelled while PLACED or ACCEPTED.`,
    );
  }

  cancelOrderTimer(order.id);
  const nowIso = new Date().toISOString();
  const cleanReason = reason?.trim().slice(0, 200) || "Cancelled by customer";
  const nextTimeline: OrderStatusEvent[] = [
    ...order.timeline,
    { status: "CANCELLED", timestamp: nowIso, note: cleanReason },
  ];

  db.prepare(`
    UPDATE orders
    SET status = 'CANCELLED', cancel_reason = ?, timeline_json = ?, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(cleanReason, JSON.stringify(nextTimeline), nowIso, order.id, user.id);

  const updated = getOrderById(user, order.id);
  eventBus.emitOrderUpdate(updated);
  return updated;
}

export function getUserPreferencesSummary(user: User): {
  favorite_restaurants: Array<{ restaurant_id: string; restaurant_name: string; order_count: number; last_order_items: OrderItem[] }>;
  usual_order: { restaurant_id: string; restaurant_name: string; items: OrderItem[]; total: number } | null;
} {
  const orders = listUserOrders(user).filter((o) => o.status !== "CANCELLED");
  if (orders.length === 0) {
    return { favorite_restaurants: [], usual_order: null };
  }

  const byRest = new Map<
    string,
    { restaurant_id: string; restaurant_name: string; order_count: number; last_order_items: OrderItem[] }
  >();
  for (const o of orders) {
    const existing = byRest.get(o.restaurant_id);
    if (existing) {
      existing.order_count += 1;
    } else {
      byRest.set(o.restaurant_id, {
        restaurant_id: o.restaurant_id,
        restaurant_name: o.restaurant_name,
        order_count: 1,
        last_order_items: o.items,
      });
    }
  }

  const favorites = [...byRest.values()].sort((a, b) => b.order_count - a.order_count).slice(0, 3);
  const top = orders[0];
  return {
    favorite_restaurants: favorites,
    usual_order: {
      restaurant_id: top.restaurant_id,
      restaurant_name: top.restaurant_name,
      items: top.items,
      total: top.total,
    },
  };
}

// ==========================================
// Bonus: Group Orders (shared link)
// ==========================================
export function createGroupOrder(user: User, restaurantId: string): GroupOrder {
  const db = getDb();
  const restRow = db
    .prepare("SELECT * FROM restaurants WHERE id = ?")
    .get(restaurantId.trim()) as RestaurantRow | undefined;
  if (!restRow) {
    throw new AppError(404, "NOT_FOUND", `Restaurant "${restaurantId}" not found.`);
  }
  if (restRow.is_open !== 1) {
    throw new AppError(400, "CLOSED_RESTAURANT", `Restaurant "${restRow.name}" is closed.`);
  }

  const code = crypto.randomBytes(3).toString("hex").toUpperCase();
  db.prepare("INSERT INTO group_orders (code, host_user_id, restaurant_id, status, created_at) VALUES (?, ?, ?, 'OPEN', ?)").run(
    code,
    user.id,
    restRow.id,
    new Date().toISOString(),
  );
  return getGroupOrder(code);
}

export function getGroupOrder(code: string): GroupOrder {
  const db = getDb();
  const row = db
    .prepare(`
      SELECT g.*, u.name as host_name, r.name as restaurant_name, r.city as city
      FROM group_orders g
      JOIN users u ON g.host_user_id = u.id
      JOIN restaurants r ON g.restaurant_id = r.id
      WHERE UPPER(g.code) = UPPER(?)
    `)
    .get(code.trim()) as
    | {
        code: string;
        host_user_id: string;
        host_name: string;
        restaurant_id: string;
        restaurant_name: string;
        city: string;
        status: "OPEN" | "LOCKED" | "ORDERED";
        created_at: string;
      }
    | undefined;

  if (!row) {
    throw new AppError(404, "NOT_FOUND", `Group order "${code}" not found.`);
  }

  const itemRows = db
    .prepare(`
      SELECT gi.id, gi.member_name, gi.dish_id, gi.quantity, d.name as dish_name, d.price as unit_price, d.veg_type, d.allergens_json
      FROM group_order_items gi
      JOIN dishes d ON gi.dish_id = d.id
      WHERE gi.group_code = ?
      ORDER BY gi.created_at ASC
    `)
    .all(row.code) as unknown as Array<{
    id: string;
    member_name: string;
    dish_id: string;
    quantity: number;
    dish_name: string;
    unit_price: number;
    veg_type: string;
    allergens_json: string;
  }>;

  const items = itemRows.map((i) => ({
    id: i.id,
    member_name: i.member_name,
    dish_id: i.dish_id,
    dish_name: i.dish_name,
    unit_price: i.unit_price,
    quantity: i.quantity,
    line_total: i.unit_price * i.quantity,
    veg_type: i.veg_type as GroupOrder["items"][number]["veg_type"],
    allergens: JSON.parse(i.allergens_json || "[]") as string[],
  }));

  return {
    code: row.code,
    host_user_id: row.host_user_id,
    host_name: row.host_name,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    city: row.city,
    status: row.status,
    items,
    total: items.reduce((s, i) => s + i.line_total, 0),
    created_at: row.created_at,
  };
}

export function addGroupOrderItem(
  code: string,
  memberName: string,
  dishId: string,
  quantity = 1,
): GroupOrder {
  const db = getDb();
  const group = getGroupOrder(code);
  if (group.status !== "OPEN") {
    throw new AppError(400, "INVALID_STATE", "This group order is no longer accepting items.");
  }
  const dishRow = db
    .prepare("SELECT * FROM dishes WHERE id = ? AND restaurant_id = ?")
    .get(dishId.trim(), group.restaurant_id) as DishRow | undefined;
  if (!dishRow) {
    throw new AppError(404, "NOT_FOUND", `Dish "${dishId}" is not on ${group.restaurant_name}'s menu.`);
  }
  const qty = Math.max(1, Math.min(Math.floor(Number(quantity) || 1), 20));
  db.prepare(
    "INSERT INTO group_order_items (id, group_code, member_name, dish_id, quantity, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(
    `gi_${crypto.randomBytes(6).toString("hex")}`,
    group.code,
    memberName.trim().slice(0, 40) || "Friend",
    dishRow.id,
    qty,
    new Date().toISOString(),
  );
  const updated = getGroupOrder(group.code);
  eventBus.emitGroupUpdate(updated);
  return updated;
}

export function syncGroupOrderToHostCart(user: User, code: string): { cart: CartSummary; skipped: string[] } {
  const group = getGroupOrder(code);
  if (group.host_user_id !== user.id) {
    throw new AppError(403, "FORBIDDEN", "Only the host can import this group order into their cart.");
  }
  const skipped: string[] = [];
  for (const item of group.items) {
    try {
      addToCart(user, { dish_id: item.dish_id, quantity: item.quantity, replace_cart: false });
    } catch (err) {
      skipped.push(`${item.member_name}: ${item.dish_name} (${err instanceof Error ? err.message : "blocked"})`);
    }
  }
  return { cart: viewCart(user), skipped };
}

// ==========================================
// Bonus: Time-of-day & weather suggestions
// ==========================================
export function getContextualSuggestions(
  user: User,
  options?: { hour?: number; weather?: string },
): {
  time_label: string;
  weather: string;
  greeting: string;
  chips: Array<{ label: string; prompt: string }>;
} {
  const hour = options?.hour ?? new Date().getHours();
  const weather = (options?.weather ?? "pleasant").toLowerCase();

  let timeLabel = "Dinner";
  let greeting = `Hungry in ${user.city}? Tell Genie what you're craving.`;
  const chips: Array<{ label: string; prompt: string }> = [];

  if (hour >= 5 && hour < 11) {
    timeLabel = "Breakfast";
    greeting = `Good morning! Looking for a quick ${user.diet} breakfast in ${user.city}?`;
    chips.push({ label: "Quick breakfast under ₹250", prompt: `something light for breakfast under 250 in ${user.city}` });
  } else if (hour >= 11 && hour < 16) {
    timeLabel = "Lunch";
    greeting = `Lunchtime in ${user.city}! Let's find something delicious under ₹${user.default_budget}.`;
    chips.push({ label: `Lunch under ₹${Math.min(350, user.default_budget)}`, prompt: `spicy lunch under ${Math.min(350, user.default_budget)} arriving in 30 minutes` });
  } else if (hour >= 16 && hour < 19) {
    timeLabel = "Evening Snacks";
    greeting = `Chai & snack o'clock in ${user.city}!`;
    chips.push({ label: "Evening street snacks", prompt: `crispy snacks under 250` });
  } else if (hour >= 19 && hour < 23) {
    timeLabel = "Dinner";
    greeting = `Good evening! Ready for dinner in ${user.city}?`;
    chips.push({ label: `Dinner under ₹${user.default_budget}`, prompt: `order dinner under ${user.default_budget}` });
  } else {
    timeLabel = "Late Night";
    greeting = `Late night cravings in ${user.city}? Checking open kitchens.`;
    chips.push({ label: "Open late night bites", prompt: `something tasty under 350 arriving fast` });
  }

  if (weather.includes("rain")) {
    chips.push({ label: "Rainy day comfort food", prompt: "something hot and spicy for a rainy evening under 350" });
  } else if (weather.includes("hot") || weather.includes("summer")) {
    chips.push({ label: "Cool & light meal", prompt: "a light refreshing meal or dessert under 250" });
  } else {
    chips.push({ label: "Sweet dessert under ₹200", prompt: "a dessert under 200" });
  }

  const prefs = getUserPreferencesSummary(user);
  if (prefs.usual_order) {
    chips.unshift({
      label: `Your usual (${prefs.usual_order.restaurant_name})`,
      prompt: `order my usual from ${prefs.usual_order.restaurant_name}`,
    });
  }

  chips.push({ label: "Hinglish order", prompt: "kuch teekha 300 ke andar bhejo, jaldi chahiye" });

  return { time_label: timeLabel, weather, greeting, chips: chips.slice(0, 4) };
}
