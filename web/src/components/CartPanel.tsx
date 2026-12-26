import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MapPin,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
  Users,
} from "lucide-react";
import type { CartSummary, OrderPreview } from "../api";

function VegDot({ type }: { type: "veg" | "egg" | "nonveg" }) {
  const color = type === "veg" ? "border-emerald-600 text-emerald-600" : type === "egg" ? "border-amber-600 text-amber-600" : "border-rose-600 text-rose-600";
  const dot = type === "veg" ? "bg-emerald-600" : type === "egg" ? "bg-amber-600" : "bg-rose-600";
  return (
    <span className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border ${color}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
    </span>
  );
}

export function CartPanel({
  cart,
  preview,
  onUpdateQty,
  onClear,
  onPreview,
  onPlaceOrder,
  onCreateGroupOrder,
  busy,
}: {
  cart: CartSummary | null;
  preview: OrderPreview | null;
  onUpdateQty: (dishId: string, qty: number) => void;
  onClear: () => void;
  onPreview: () => void;
  onPlaceOrder: (confirmationId: string, confirmHighValue: boolean) => void;
  onCreateGroupOrder: (restaurantId: string) => void;
  busy: boolean;
}) {
  const [highValueAck, setHighValueAck] = useState(false);

  if (!cart || cart.items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center text-center py-12 px-4">
        <div className="h-14 w-14 rounded-2xl bg-orange-50 text-[#fc8019] flex items-center justify-center mb-3">
          <ShoppingBag className="h-7 w-7" />
        </div>
        <h3 className="font-bold text-stone-800 text-sm">Your cart is empty</h3>
        <p className="text-xs text-stone-500 mt-1 max-w-[220px]">
          Ask Genie for food — items passing your diet & allergen checks appear live here.
        </p>
      </div>
    );
  }

  const budgetPct = Math.min(100, Math.round((cart.total / Math.max(1, cart.default_budget)) * 100));
  const needsHighVal = Boolean(preview?.requires_high_value_confirmation);

  return (
    <div className="space-y-4">
      {/* Restaurant Header */}
      <div className="rounded-2xl bg-gradient-to-br from-orange-50 to-amber-50/40 border border-orange-100 p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-sm font-bold text-stone-900">{cart.restaurant_name}</div>
            <div className="flex items-center gap-2 text-xs text-stone-500 mt-0.5">
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3 text-[#fc8019]" />
                ~{cart.eta_minutes} mins
              </span>
              <span>•</span>
              <span>{cart.item_count} item{cart.item_count > 1 ? "s" : ""}</span>
            </div>
          </div>
          <div className="flex items-center gap-1">
            {cart.restaurant_id && (
              <button
                type="button"
                title="Start Group Order Link"
                onClick={() => onCreateGroupOrder(cart.restaurant_id!)}
                className="inline-flex items-center gap-1 rounded-lg bg-white border border-orange-200 px-2 py-1 text-[11px] font-semibold text-orange-700 hover:bg-orange-50 cursor-pointer"
              >
                <Users className="h-3 w-3" />
                Group
              </button>
            )}
            <button
              type="button"
              title="Clear cart"
              onClick={onClear}
              className="p-1.5 rounded-lg text-stone-400 hover:text-rose-600 hover:bg-white cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <div className="mt-2 flex items-start gap-1.5 text-[11px] text-stone-500">
          <MapPin className="h-3 w-3 mt-0.5 shrink-0 text-stone-400" />
          <span className="line-clamp-1">{cart.delivery_address}</span>
        </div>
      </div>

      {/* Items */}
      <div className="space-y-2">
        {cart.items.map((item) => (
          <div
            key={item.dish_id}
            className="flex items-center justify-between gap-2 rounded-xl border border-stone-200/80 bg-white px-3 py-2.5"
          >
            <div className="flex items-start gap-2 min-w-0">
              <div className="mt-1"><VegDot type={item.veg_type} /></div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-stone-900 truncate">{item.dish_name}</div>
                <div className="text-[11px] text-stone-500">
                  ₹{item.unit_price}
                  {item.jain_friendly && (
                    <span className="ml-1.5 text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                      Jain
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="inline-flex items-center rounded-lg border border-stone-200 bg-stone-50">
                <button
                  type="button"
                  onClick={() => onUpdateQty(item.dish_id, item.quantity - 1)}
                  className="p-1 text-stone-600 hover:text-[#fc8019] cursor-pointer"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <span className="w-6 text-center text-xs font-bold text-stone-800">{item.quantity}</span>
                <button
                  type="button"
                  onClick={() => onUpdateQty(item.dish_id, item.quantity + 1)}
                  className="p-1 text-stone-600 hover:text-[#fc8019] cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
              <div className="w-12 text-right text-xs font-bold text-stone-900">₹{item.line_total}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Budget Meter */}
      <div className="rounded-xl bg-stone-50 border border-stone-200/70 p-3 space-y-1.5">
        <div className="flex justify-between text-[11px]">
          <span className="font-medium text-stone-500">Default budget</span>
          <span className={`font-bold ${cart.exceeds_default_budget ? "text-amber-700" : "text-emerald-700"}`}>
            ₹{cart.total} / ₹{cart.default_budget}
          </span>
        </div>
        <div className="h-1.5 rounded-full bg-stone-200 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all ${
              cart.requires_high_value_confirmation
                ? "bg-rose-500"
                : cart.exceeds_default_budget
                  ? "bg-amber-500"
                  : "bg-emerald-500"
            }`}
            style={{ width: `${budgetPct}%` }}
          />
        </div>
      </div>

      {/* Bill breakdown */}
      <div className="rounded-xl border border-stone-200/80 bg-white p-3.5 text-xs space-y-1.5">
        <div className="flex justify-between text-stone-600">
          <span>Item subtotal</span>
          <span>₹{cart.subtotal}</span>
        </div>
        <div className="flex justify-between text-stone-600">
          <span>Delivery fee {cart.delivery_fee === 0 && <span className="text-emerald-600 font-semibold">(Free ≥₹500)</span>}</span>
          <span>{cart.delivery_fee === 0 ? "₹0" : `₹${cart.delivery_fee}`}</span>
        </div>
        <div className="flex justify-between text-stone-600">
          <span>GST (5%)</span>
          <span>₹{cart.taxes}</span>
        </div>
        <div className="pt-2 mt-1 border-t border-stone-100 flex justify-between font-bold text-stone-900 text-sm">
          <span>To Pay</span>
          <span>₹{cart.total}</span>
        </div>
      </div>

      {/* High-value warning */}
      {cart.requires_high_value_confirmation && (
        <div className="rounded-xl bg-amber-50 border border-amber-300 p-3 flex items-start gap-2 text-xs text-amber-900">
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">High-value order (&gt; ₹2,000)</div>
            <div className="text-amber-800/90 mt-0.5">
              Explicit second confirmation is required by Twiggy guardrails before this order can be placed.
            </div>
          </div>
        </div>
      )}

      {/* Preview / Confirm CTA */}
      {preview ? (
        <div className="rounded-2xl border-2 border-[#fc8019]/50 bg-orange-50/60 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1 font-bold text-orange-800">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Order Preview Ready
            </span>
            <span className="font-mono text-[10px] bg-white border border-orange-200 px-1.5 py-0.5 rounded text-stone-600">
              {preview.confirmation_id.slice(0, 14)}…
            </span>
          </div>

          {needsHighVal && (
            <label className="flex items-start gap-2 text-[11px] font-medium text-amber-900 bg-amber-50 p-2 rounded-lg border border-amber-200 cursor-pointer">
              <input
                type="checkbox"
                checked={highValueAck}
                onChange={(e) => setHighValueAck(e.target.checked)}
                className="mt-0.5 accent-[#fc8019]"
              />
              I explicitly confirm placing this ₹{preview.total} order (above ₹2,000).
            </label>
          )}

          <button
            type="button"
            disabled={busy || (needsHighVal && !highValueAck)}
            onClick={() => {
              onPlaceOrder(preview.confirmation_id, needsHighVal ? highValueAck : false);
              setHighValueAck(false);
            }}
            className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl text-xs shadow-sm transition cursor-pointer"
          >
            {busy ? "Placing Order..." : `Confirm & Place Order · ₹${preview.total}`}
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={onPreview}
          className="w-full bg-[#fc8019] hover:bg-[#e06706] disabled:opacity-50 text-white font-bold py-2.5 rounded-xl text-xs shadow-sm transition cursor-pointer"
        >
          {busy ? "Preparing preview..." : `Preview Order · ₹${cart.total}`}
        </button>
      )}
    </div>
  );
}
