import { CheckCircle2, Clock, FastForward, Package, XCircle } from "lucide-react";
import type { Order, OrderStatus } from "../api";

const STEPS: Array<{ key: OrderStatus; label: string }> = [
  { key: "PLACED", label: "Placed" },
  { key: "ACCEPTED", label: "Accepted" },
  { key: "PREPARING", label: "Preparing" },
  { key: "OUT_FOR_DELIVERY", label: "On the way" },
  { key: "DELIVERED", label: "Delivered" },
];

export function OrderTrackerList({
  orders,
  onCancel,
  onAdvance,
}: {
  orders: Order[];
  onCancel: (id: string) => void;
  onAdvance: (id: string) => void;
}) {
  if (orders.length === 0) {
    return (
      <div className="text-center py-10 px-4 text-xs text-stone-500">
        <Package className="h-8 w-8 mx-auto text-stone-300 mb-2" />
        No orders yet. Confirm a preview to watch live SSE tracking!
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {orders.map((order) => {
        const isCancelled = order.status === "CANCELLED";
        const isDelivered = order.status === "DELIVERED";
        const currentIdx = STEPS.findIndex((s) => s.key === order.status);
        const canCancel = order.status === "PLACED" || order.status === "ACCEPTED";

        return (
          <div
            key={order.id}
            className="rounded-2xl border border-stone-200/80 bg-white p-3.5 shadow-2xs space-y-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-stone-900">{order.restaurant_name}</div>
                <div className="text-[10px] font-mono text-stone-400">{order.id}</div>
              </div>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  isCancelled
                    ? "bg-rose-50 text-rose-700"
                    : isDelivered
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-orange-50 text-orange-700"
                }`}
              >
                {isCancelled ? (
                  <XCircle className="h-3 w-3" />
                ) : isDelivered ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : (
                  <Clock className="h-3 w-3" />
                )}
                {order.status.replace(/_/g, " ")}
              </span>
            </div>

            {!isCancelled && (
              <div className="flex items-center gap-1">
                {STEPS.map((s, idx) => {
                  const done = idx <= currentIdx;
                  return (
                    <div key={s.key} className="flex-1">
                      <div
                        className={`h-1.5 rounded-full transition-all ${
                          done ? (isDelivered ? "bg-emerald-500" : "bg-[#fc8019]") : "bg-stone-200"
                        }`}
                      />
                      <div
                        className={`text-[9px] mt-1 font-medium truncate ${
                          done ? "text-stone-800" : "text-stone-400"
                        }`}
                      >
                        {s.label}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="text-[11px] text-stone-600 space-y-0.5">
              {order.items.map((i) => (
                <div key={i.dish_id} className="flex justify-between">
                  <span className="truncate pr-2">{i.quantity}× {i.dish_name}</span>
                  <span className="font-medium shrink-0">₹{i.line_total}</span>
                </div>
              ))}
              <div className="pt-1.5 mt-1 border-t border-stone-100 flex justify-between font-bold text-stone-900">
                <span>Total {!isCancelled && !isDelivered ? `· ~${order.eta_minutes} min` : ""}</span>
                <span>₹{order.total}</span>
              </div>
            </div>

            {!isCancelled && !isDelivered && (
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onAdvance(order.id)}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 text-[11px] font-semibold py-1.5 cursor-pointer"
                >
                  <FastForward className="h-3 w-3" />
                  Step status
                </button>
                {canCancel && (
                  <button
                    type="button"
                    onClick={() => onCancel(order.id)}
                    className="rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-[11px] font-semibold px-3 py-1.5 cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
