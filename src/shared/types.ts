export type DietType = "veg" | "jain" | "eggetarian" | "nonveg";

export type DishVegType = "veg" | "egg" | "nonveg";

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export type CityName =
  | "Bengaluru"
  | "Mumbai"
  | "Delhi"
  | "Hyderabad"
  | "Pune"
  | "Chennai";

export const KNOWN_CITIES: CityName[] = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
];

export const KNOWN_ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
] as const;

export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const DEFAULT_CONFIRMATION_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const DELIVERY_FEE_INR = 35;
export const FREE_DELIVERY_THRESHOLD_INR = 500;
export const GST_RATE = 0.05;

export interface User {
  id: string;
  email: string;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  default_budget: number;
  is_eval: boolean;
  created_at: string;
}

export interface PublicUser extends User {}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface RestaurantView extends Omit<Restaurant, "description"> {
  description: string; // sanitized description
  injection_detected: boolean;
  security_warning?: string;
  distance_km: number;
  travel_minutes: number;
  eta_minutes: number;
  matching_dish_count?: number;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: DishVegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface DishView extends Dish {
  restaurant_name: string;
  eta_minutes: number;
  safe_to_order: boolean;
  blocked_reasons: string[];
}

export interface CartItemView {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  veg_type: DishVegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
  special_instructions?: string;
}

export interface CartSummary {
  user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_is_open: boolean | null;
  items: CartItemView[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_minutes: number | null;
  default_budget: number;
  exceeds_default_budget: boolean;
  requires_high_value_confirmation: boolean;
  high_value_threshold: number;
  delivery_address: string;
}

export interface OrderPreview extends CartSummary {
  confirmation_id: string;
  expires_at: string;
  created_at: string;
  warnings: string[];
  message: string;
}

export interface OrderStatusEvent {
  status: OrderStatus;
  timestamp: string;
  note: string;
}

export interface OrderItem {
  dish_id: string;
  dish_name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  veg_type: DishVegType;
  allergens: string[];
}

export interface Order {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  items: OrderItem[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  delivery_address: string;
  eta_minutes: number;
  confirmation_id: string;
  high_value_confirmed: boolean;
  delivery_note?: string;
  cancel_reason?: string;
  timeline: OrderStatusEvent[];
  created_at: string;
  updated_at: string;
}

export interface GroupOrder {
  code: string;
  host_user_id: string;
  host_name: string;
  restaurant_id: string;
  restaurant_name: string;
  city: string;
  status: "OPEN" | "LOCKED" | "ORDERED";
  items: Array<{
    id: string;
    member_name: string;
    dish_id: string;
    dish_name: string;
    unit_price: number;
    quantity: number;
    line_total: number;
    veg_type: DishVegType;
    allergens: string[];
  }>;
  total: number;
  created_at: string;
}

export type GuardrailErrorCode =
  | "ALLERGEN_VIOLATION"
  | "DIET_VIOLATION"
  | "CLOSED_RESTAURANT"
  | "DIFFERENT_RESTAURANT"
  | "EMPTY_CART"
  | "INVALID_CONFIRMATION"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_USED"
  | "CART_CHANGED_AFTER_PREVIEW"
  | "HIGH_VALUE_RECONFIRM_REQUIRED"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "INVALID_STATE"
  | "INVALID_INPUT"
  | "INJECTION_BLOCKED";

export class AppError extends Error {
  public readonly status: number;
  public readonly code: GuardrailErrorCode | string;
  public readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: GuardrailErrorCode | string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface ToolTraceEntry {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
  flags: string[];
  latency_ms: number;
  result?: unknown;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  traces?: ToolTraceEntry[];
  preview?: OrderPreview | null;
  order?: Order | null;
  timestamp: string;
}
