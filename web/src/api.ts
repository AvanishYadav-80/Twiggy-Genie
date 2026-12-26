export type DietType = "veg" | "jain" | "eggetarian" | "nonveg";
export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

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
}

export interface CartItemView {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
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
  warnings: string[];
  message: string;
}

export interface Order {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  items: Array<{
    dish_id: string;
    dish_name: string;
    unit_price: number;
    quantity: number;
    line_total: number;
    veg_type: "veg" | "egg" | "nonveg";
    allergens: string[];
  }>;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  delivery_address: string;
  eta_minutes: number;
  confirmation_id: string;
  high_value_confirmed: boolean;
  timeline: Array<{ status: OrderStatus; timestamp: string; note: string }>;
  created_at: string;
  updated_at: string;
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
  role: "user" | "assistant";
  content: string;
  traces?: ToolTraceEntry[];
  preview?: OrderPreview | null;
  order?: Order | null;
  usage?: { total_tokens: number; estimated_cost_usd: number };
  timestamp: string;
  streaming?: boolean;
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
    veg_type: "veg" | "egg" | "nonveg";
    allergens: string[];
  }>;
  total: number;
}

export interface SuggestionsResponse {
  time_label: string;
  weather: string;
  greeting: string;
  chips: Array<{ label: string; prompt: string }>;
}

const TOKEN_KEY = "twiggy_genie_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((options.headers as Record<string, string>) ?? {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  login: (email: string, password: string) =>
    apiFetch<{ user: User; token: string }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  signup: (payload: {
    email: string;
    password: string;
    name: string;
    city: string;
    diet: DietType;
    allergens: string[];
    default_budget: number;
    address?: string;
  }) =>
    apiFetch<{ user: User; token: string }>("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getProfile: () => apiFetch<{ user: User; preferences: { usual_order: { restaurant_id: string; restaurant_name: string; items: Array<{ dish_name: string; quantity: number }>; total: number } | null } }>("/api/profile"),
  updateProfile: (payload: Partial<User>) =>
    apiFetch<{ user: User }>("/api/profile", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  getSuggestions: (weather?: string) =>
    apiFetch<SuggestionsResponse>(`/api/suggestions${weather ? `?weather=${encodeURIComponent(weather)}` : ""}`),
  getCart: () => apiFetch<CartSummary>("/api/cart"),
  updateCartItem: (dishId: string, quantity: number) =>
    apiFetch<{ cart: CartSummary }>(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: "PATCH",
      body: JSON.stringify({ quantity }),
    }),
  clearCart: () => apiFetch<{ cart: CartSummary }>("/api/cart", { method: "DELETE" }),
  previewOrder: () => apiFetch<OrderPreview>("/api/orders/preview", { method: "POST" }),
  placeOrder: (confirmation_id: string, confirm_high_value = false) =>
    apiFetch<Order>("/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmation_id, confirm_high_value }),
    }),
  getOrders: () => apiFetch<{ orders: Order[] }>("/api/orders"),
  cancelOrder: (orderId: string, reason?: string) =>
    apiFetch<Order>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  advanceOrder: (orderId: string) =>
    apiFetch<Order>(`/api/orders/${encodeURIComponent(orderId)}/advance`, {
      method: "POST",
    }),
  getChatHistory: () =>
    apiFetch<{
      messages: Array<{
        id: string;
        role: "user" | "assistant";
        content: string;
        metadata?: {
          traces?: ToolTraceEntry[];
          preview?: OrderPreview | null;
          order?: Order | null;
          usage?: { total_tokens: number; estimated_cost_usd: number };
        };
        created_at: string;
      }>;
      llm_configured: boolean;
      provider: string | null;
      model: string | null;
    }>("/api/chat/history"),
  clearChatHistory: () => apiFetch<{ ok: boolean }>("/api/chat/history", { method: "DELETE" }),
  createGroupOrder: (restaurantId: string) =>
    apiFetch<GroupOrder>("/api/group-orders", {
      method: "POST",
      body: JSON.stringify({ restaurant_id: restaurantId }),
    }),
  getGroupOrder: (code: string) => apiFetch<GroupOrder>(`/api/group-orders/${encodeURIComponent(code)}`),
  getGroupMenu: (code: string) =>
    apiFetch<{
      restaurant: { id: string; name: string; city: string; cuisine: string; rating: number };
      dishes: Array<{ id: string; name: string; price: number; veg_type: "veg" | "egg" | "nonveg"; spice_level: number; allergens: string[] }>;
    }>(`/api/group-orders/${encodeURIComponent(code)}/menu`),
  addGroupItem: (code: string, member_name: string, dish_id: string, quantity = 1) =>
    apiFetch<GroupOrder>(`/api/group-orders/${encodeURIComponent(code)}/items`, {
      method: "POST",
      body: JSON.stringify({ member_name, dish_id, quantity }),
    }),
  syncGroupOrder: (code: string) =>
    apiFetch<{ cart: CartSummary; skipped: string[] }>(`/api/group-orders/${encodeURIComponent(code)}/sync`, {
      method: "POST",
    }),
};

export async function streamGenieChat(
  message: string,
  handlers: {
    onToolStart?: (data: { id: string; tool: string; args: Record<string, unknown> }) => void;
    onToolResult?: (data: ToolTraceEntry) => void;
    onToken?: (text: string) => void;
    onCartUpdate?: (cart: CartSummary) => void;
    onPreviewUpdate?: (preview: OrderPreview) => void;
    onOrderUpdate?: (order: Order) => void;
    onDone?: (data: { reply: string; usage: { total_tokens: number; estimated_cost_usd: number } }) => void;
    onError?: (msg: string) => void;
  },
): Promise<void> {
  const token = getStoredToken();
  const res = await fetch("/api/chat/stream", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ message }),
  });

  if (!res.ok || !res.body) {
    const errData = await res.json().catch(() => ({}));
    handlers.onError?.(errData.message || `Chat failed (${res.status})`);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";

    for (const chunk of parts) {
      let eventName = "message";
      let dataLine = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) eventName = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;
      let parsed: any;
      try {
        parsed = JSON.parse(dataLine);
      } catch {
        continue;
      }

      switch (eventName) {
        case "tool_start":
          handlers.onToolStart?.(parsed);
          break;
        case "tool_result":
          handlers.onToolResult?.(parsed);
          break;
        case "token":
          handlers.onToken?.(parsed.text || "");
          break;
        case "cart_update":
          handlers.onCartUpdate?.(parsed);
          break;
        case "preview_update":
          handlers.onPreviewUpdate?.(parsed);
          break;
        case "order_update":
          handlers.onOrderUpdate?.(parsed);
          break;
        case "done":
          handlers.onDone?.(parsed);
          break;
        case "error":
          handlers.onError?.(parsed.message || "Unknown error");
          break;
      }
    }
  }
}
