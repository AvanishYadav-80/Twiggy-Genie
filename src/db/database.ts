import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { SCHEMA_SQL } from "./schema.js";
import type {
  DietType,
  Dish,
  DishVegType,
  Order,
  OrderItem,
  OrderStatus,
  OrderStatusEvent,
  Restaurant,
  User,
} from "../shared/types.js";

let dbInstance: DatabaseSync | null = null;
let currentDbPath: string | null = null;

export function getDb(dbPath?: string): DatabaseSync {
  if (dbInstance && dbPath === undefined) {
    return dbInstance;
  }
  const targetPath = dbPath ?? process.env.DB_PATH ?? path.resolve(process.cwd(), "twiggy.db");
  if (dbInstance && currentDbPath === targetPath) {
    return dbInstance;
  }
  if (targetPath !== ":memory:") {
    const dir = path.dirname(path.resolve(targetPath));
    fs.mkdirSync(dir, { recursive: true });
  }
  const db = new DatabaseSync(targetPath);
  db.exec(SCHEMA_SQL);
  dbInstance = db;
  currentDbPath = targetPath;
  return db;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    currentDbPath = null;
  }
}

export function resetDbForTesting(dbPath = ":memory:"): DatabaseSync {
  closeDb();
  return getDb(dbPath);
}

// Row mappers
export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: string;
  allergens_json: string;
  default_budget: number;
  is_eval: number;
  created_at: string;
}

export function mapUserRow(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    address: row.address,
    city: row.city,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet as DietType,
    allergens: JSON.parse(row.allergens_json || "[]") as string[],
    default_budget: row.default_budget,
    is_eval: row.is_eval === 1,
    created_at: row.created_at,
  };
}

export interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: number;
  price_band: number;
}

export function mapRestaurantRow(row: RestaurantRow): Restaurant {
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    description: row.description,
    lat: row.lat,
    lng: row.lng,
    rating: row.rating,
    open_hours: row.open_hours,
    is_open: row.is_open === 1,
    price_band: row.price_band,
  };
}

export interface DishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: number;
  spice_level: number;
  allergens_json: string;
  price: number;
  prep_minutes: number;
  rating: number;
}

export function mapDishRow(row: DishRow): Dish {
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    name: row.name,
    veg_type: row.veg_type as DishVegType,
    jain_friendly: row.jain_friendly === 1,
    spice_level: row.spice_level,
    allergens: JSON.parse(row.allergens_json || "[]") as string[],
    price: row.price,
    prep_minutes: row.prep_minutes,
    rating: row.rating,
  };
}

export interface OrderRow {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: string;
  items_json: string;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  delivery_address: string;
  eta_minutes: number;
  confirmation_id: string;
  high_value_confirmed: number;
  delivery_note: string | null;
  cancel_reason: string | null;
  timeline_json: string;
  created_at: string;
  updated_at: string;
}

export function mapOrderRow(row: OrderRow): Order {
  return {
    id: row.id,
    user_id: row.user_id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    status: row.status as OrderStatus,
    items: JSON.parse(row.items_json || "[]") as OrderItem[],
    subtotal: row.subtotal,
    delivery_fee: row.delivery_fee,
    taxes: row.taxes,
    total: row.total,
    delivery_address: row.delivery_address,
    eta_minutes: row.eta_minutes,
    confirmation_id: row.confirmation_id,
    high_value_confirmed: row.high_value_confirmed === 1,
    delivery_note: row.delivery_note ?? undefined,
    cancel_reason: row.cancel_reason ?? undefined,
    timeline: JSON.parse(row.timeline_json || "[]") as OrderStatusEvent[],
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}
