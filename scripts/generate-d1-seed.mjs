import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const DATA_DIR = path.resolve(process.cwd(), "data/twiggy_genie_v1");
const OUT_FILE = path.resolve(process.cwd(), "worker/seed.sql");

function sqlStr(val) {
  if (val === null || val === undefined) return "NULL";
  return `'${String(val).replace(/'/g, "''")}'`;
}

function hashPasswordPbkdf2(password, iterations = 5000) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(password, salt, iterations, 32, "sha256");
  return `pbkdf2$${iterations}$${salt.toString("hex")}$${derived.toString("hex")}`;
}

const restaurants = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "restaurants.json"), "utf8"));
const dishes = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "dishes.json"), "utf8"));

const lines = [];
lines.push("-- Generated from data/twiggy_genie_v1 (preserving IDs R001..R120, D0001..D3000)");

for (const r of restaurants) {
  lines.push(
    `INSERT OR REPLACE INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band) VALUES (${sqlStr(r.id)}, ${sqlStr(r.name)}, ${sqlStr(r.city)}, ${sqlStr(r.cuisine)}, ${sqlStr(r.description)}, ${r.lat}, ${r.lng}, ${r.rating}, ${sqlStr(r.open_hours)}, ${r.is_open ? 1 : 0}, ${r.price_band});`,
  );
}

for (const d of dishes) {
  lines.push(
    `INSERT OR REPLACE INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens_json, price, prep_minutes, rating) VALUES (${sqlStr(d.id)}, ${sqlStr(d.restaurant_id)}, ${sqlStr(d.name)}, ${sqlStr(d.veg_type)}, ${d.jain_friendly ? 1 : 0}, ${d.spice_level}, ${sqlStr(JSON.stringify(d.allergens ?? []))}, ${d.price}, ${d.prep_minutes}, ${d.rating});`,
  );
}

const now = "2026-12-20T12:00:00.000Z";
const demoPassword = "twiggy-demo-password";
const demoUsers = [
  {
    id: "user_demo_ananya",
    email: "ananya@twiggy.app",
    name: "Ananya Sharma",
    address: "14, Indiranagar 100ft Rd, Bengaluru 560038",
    city: "Bengaluru",
    lat: 12.9716,
    lng: 77.5946,
    diet: "veg",
    allergens: ["peanut"],
    default_budget: 450,
  },
  {
    id: "user_demo_jain",
    email: "rohan@twiggy.app",
    name: "Rohan Mehta",
    address: "42, Pali Hill, Bandra West, Mumbai 400050",
    city: "Mumbai",
    lat: 19.076,
    lng: 72.8777,
    diet: "jain",
    allergens: ["gluten"],
    default_budget: 500,
  },
  {
    id: "user_demo_priya",
    email: "priya@twiggy.app",
    name: "Priya Nair",
    address: "9, Khader Nawaz Khan Rd, Nungambakkam, Chennai 600006",
    city: "Chennai",
    lat: 13.0827,
    lng: 80.2707,
    diet: "nonveg",
    allergens: ["shellfish"],
    default_budget: 600,
  },
];

for (const u of demoUsers) {
  lines.push(
    `INSERT OR IGNORE INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens_json, default_budget, is_eval, created_at) VALUES (${sqlStr(u.id)}, ${sqlStr(u.email)}, ${sqlStr(hashPasswordPbkdf2(demoPassword))}, ${sqlStr(u.name)}, ${sqlStr(u.address)}, ${sqlStr(u.city)}, ${u.lat}, ${u.lng}, ${sqlStr(u.diet)}, ${sqlStr(JSON.stringify(u.allergens))}, ${u.default_budget}, 0, ${sqlStr(now)});`,
  );
}

// Seed 1 historical delivered order for Ananya so G2 ("Your usual") works immediately
const ananyaDish = dishes
  .filter((d) => d.restaurant_id === "R001" && d.veg_type === "veg" && !(d.allergens ?? []).includes("peanut"))
  .sort((a, b) => b.rating - a.rating)[0];

if (ananyaDish) {
  const subtotal = ananyaDish.price;
  const deliveryFee = subtotal >= 500 ? 0 : 35;
  const taxes = Math.round(subtotal * 0.05);
  const total = subtotal + deliveryFee + taxes;
  const timeline = [
    { status: "PLACED", timestamp: now, note: "Order placed" },
    { status: "ACCEPTED", timestamp: now, note: "Restaurant accepted" },
    { status: "PREPARING", timestamp: now, note: "Preparing your food" },
    { status: "OUT_FOR_DELIVERY", timestamp: now, note: "Delivery partner on the way" },
    { status: "DELIVERED", timestamp: now, note: "Delivered" },
  ];
  const items = [
    {
      dish_id: ananyaDish.id,
      dish_name: ananyaDish.name,
      unit_price: ananyaDish.price,
      quantity: 1,
      line_total: ananyaDish.price,
      veg_type: ananyaDish.veg_type,
      allergens: ananyaDish.allergens ?? [],
    },
  ];
  lines.push(
    `INSERT OR IGNORE INTO orders (id, user_id, restaurant_id, restaurant_name, status, items_json, subtotal, delivery_fee, taxes, total, delivery_address, eta_minutes, confirmation_id, high_value_confirmed, delivery_note, cancel_reason, timeline_json, step_offset, created_at, updated_at) VALUES ('ORD-SEED-001', 'user_demo_ananya', 'R001', 'Chaat Hub 1', 'DELIVERED', ${sqlStr(JSON.stringify(items))}, ${subtotal}, ${deliveryFee}, ${taxes}, ${total}, '14, Indiranagar 100ft Rd, Bengaluru 560038', 0, 'cnf_seed_history', 0, NULL, NULL, ${sqlStr(JSON.stringify(timeline))}, 10, ${sqlStr(now)}, ${sqlStr(now)});`,
  );
}

fs.writeFileSync(OUT_FILE, lines.join("\n") + "\n", "utf8");
console.log(`Generated ${OUT_FILE}: ${restaurants.length} restaurants, ${dishes.length} dishes, ${demoUsers.length} demo users.`);
