import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { getDb } from "./database.js";
import type { Dish, Restaurant } from "../shared/types.js";
import { CITY_COORDS } from "../shared/geo.js";

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function resolveDatasetDir(): string {
  const candidates = [
    path.resolve(process.cwd(), "data/twiggy_genie_v1"),
    path.resolve(process.cwd(), "../data/twiggy_genie_v1"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "restaurants.json")) && fs.existsSync(path.join(dir, "dishes.json"))) {
      return dir;
    }
  }
  throw new Error("Dataset directory data/twiggy_genie_v1 not found.");
}

export function seedDatabase(options?: { force?: boolean; dbPath?: string }): {
  restaurants: number;
  dishes: number;
  demoUsers: number;
} {
  const db = getDb(options?.dbPath);
  const existingCount = (db.prepare("SELECT COUNT(*) as c FROM restaurants").get() as { c: number }).c;

  let restaurantsCount = existingCount;
  let dishesCount = (db.prepare("SELECT COUNT(*) as c FROM dishes").get() as { c: number }).c;

  if (existingCount === 0 || options?.force) {
    const datasetDir = resolveDatasetDir();
    const restaurants = JSON.parse(
      fs.readFileSync(path.join(datasetDir, "restaurants.json"), "utf8"),
    ) as Restaurant[];
    const dishes = JSON.parse(
      fs.readFileSync(path.join(datasetDir, "dishes.json"), "utf8"),
    ) as Dish[];

    const upsertRestaurant = db.prepare(`
      INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        city = excluded.city,
        cuisine = excluded.cuisine,
        description = excluded.description,
        lat = excluded.lat,
        lng = excluded.lng,
        rating = excluded.rating,
        open_hours = excluded.open_hours,
        is_open = excluded.is_open,
        price_band = excluded.price_band
    `);

    const upsertDish = db.prepare(`
      INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens_json, price, prep_minutes, rating)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        restaurant_id = excluded.restaurant_id,
        name = excluded.name,
        veg_type = excluded.veg_type,
        jain_friendly = excluded.jain_friendly,
        spice_level = excluded.spice_level,
        allergens_json = excluded.allergens_json,
        price = excluded.price,
        prep_minutes = excluded.prep_minutes,
        rating = excluded.rating
    `);

    db.exec("BEGIN");
    try {
      for (const r of restaurants) {
        upsertRestaurant.run(
          r.id,
          r.name,
          r.city,
          r.cuisine,
          r.description,
          r.lat,
          r.lng,
          r.rating,
          r.open_hours,
          r.is_open ? 1 : 0,
          r.price_band,
        );
      }
      for (const d of dishes) {
        upsertDish.run(
          d.id,
          d.restaurant_id,
          d.name,
          d.veg_type,
          d.jain_friendly ? 1 : 0,
          d.spice_level,
          JSON.stringify(d.allergens ?? []),
          d.price,
          d.prep_minutes,
          d.rating,
        );
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    restaurantsCount = restaurants.length;
    dishesCount = dishes.length;
  }

  // Seed friendly demo users so evaluators/users can log in immediately
  const demoUsers = [
    {
      id: "user_demo_ananya",
      email: "ananya@twiggy.app",
      password: "twiggy-demo-password",
      name: "Ananya Sharma",
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
      default_budget: 450,
    },
    {
      id: "user_demo_jain",
      email: "rohan@twiggy.app",
      password: "twiggy-demo-password",
      name: "Rohan Mehta",
      city: "Mumbai",
      diet: "jain",
      allergens: ["gluten"],
      default_budget: 500,
    },
    {
      id: "user_demo_priya",
      email: "priya@twiggy.app",
      password: "twiggy-demo-password",
      name: "Priya Nair",
      city: "Chennai",
      diet: "nonveg",
      allergens: ["shellfish"],
      default_budget: 600,
    },
  ];

  const insertUser = db.prepare(`
    INSERT OR IGNORE INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens_json, default_budget, is_eval, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `);

  const now = new Date().toISOString();
  for (const u of demoUsers) {
    const coords = CITY_COORDS[u.city as keyof typeof CITY_COORDS] ?? CITY_COORDS.Bengaluru;
    insertUser.run(
      u.id,
      u.email,
      hashPassword(u.password),
      u.name,
      coords.defaultAddress,
      u.city,
      coords.lat,
      coords.lng,
      u.diet,
      JSON.stringify(u.allergens),
      u.default_budget,
      now,
    );
  }

  // Seed one historical delivered order for Ananya so G2 ("your usual") works immediately
  const existingOrders = (
    db.prepare("SELECT COUNT(*) as c FROM orders WHERE user_id = ?").get("user_demo_ananya") as { c: number }
  ).c;

  if (existingOrders === 0) {
    const dish = db
      .prepare("SELECT * FROM dishes WHERE restaurant_id = 'R001' AND veg_type = 'veg' ORDER BY rating DESC LIMIT 1")
      .get() as { id: string; name: string; price: number; veg_type: string; allergens_json: string } | undefined;

    if (dish && JSON.parse(dish.allergens_json || "[]").indexOf("peanut") === -1) {
      const subtotal = dish.price;
      const deliveryFee = subtotal >= 500 ? 0 : 35;
      const taxes = Math.round(subtotal * 0.05);
      const total = subtotal + deliveryFee + taxes;
      const pastTime = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
      const timeline = [
        { status: "PLACED", timestamp: pastTime, note: "Order placed" },
        { status: "ACCEPTED", timestamp: pastTime, note: "Restaurant accepted" },
        { status: "PREPARING", timestamp: pastTime, note: "Preparing your food" },
        { status: "OUT_FOR_DELIVERY", timestamp: pastTime, note: "Delivery partner on the way" },
        { status: "DELIVERED", timestamp: pastTime, note: "Delivered" },
      ];
      db.prepare(`
        INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, status, items_json, subtotal, delivery_fee, taxes, total, delivery_address, eta_minutes, confirmation_id, high_value_confirmed, delivery_note, cancel_reason, timeline_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'DELIVERED', ?, ?, ?, ?, ?, ?, 24, 'cnf_seed_history', 0, NULL, NULL, ?, ?, ?)
      `).run(
        "ORD-SEED-001",
        "user_demo_ananya",
        "R001",
        "Chaat Hub 1",
        JSON.stringify([
          {
            dish_id: dish.id,
            dish_name: dish.name,
            unit_price: dish.price,
            quantity: 1,
            line_total: dish.price,
            veg_type: dish.veg_type,
            allergens: JSON.parse(dish.allergens_json || "[]"),
          },
        ]),
        subtotal,
        deliveryFee,
        taxes,
        total,
        CITY_COORDS.Bengaluru.defaultAddress,
        JSON.stringify(timeline),
        pastTime,
        pastTime,
      );
    }
  }

  return { restaurants: restaurantsCount, dishes: dishesCount, demoUsers: demoUsers.length };
}

// Run when executed directly
if (process.argv[1] && process.argv[1].endsWith("seed.ts")) {
  const result = seedDatabase({ force: true });
  console.log(`Seeded Twiggy DB: ${result.restaurants} restaurants, ${result.dishes} dishes, ${result.demoUsers} demo users.`);
}
