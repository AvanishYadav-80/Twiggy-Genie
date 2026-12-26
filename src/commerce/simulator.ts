import { getDb, mapOrderRow, type OrderRow } from "../db/database.js";
import type { Order, OrderStatus, OrderStatusEvent } from "../shared/types.js";
import { eventBus } from "./events.js";

const LIFECYCLE_FLOW: Array<{ status: OrderStatus; note: string }> = [
  { status: "ACCEPTED", note: "Restaurant accepted your order" },
  { status: "PREPARING", note: "Chef is preparing your dishes fresh" },
  { status: "OUT_FOR_DELIVERY", note: "Delivery partner picked up your order and is on the way" },
  { status: "DELIVERED", note: "Order delivered! Enjoy your meal" },
];

const activeTimers = new Map<string, NodeJS.Timeout>();

function getStepDelayMs(): number {
  const envVal = Number(process.env.ORDER_STEP_MS);
  if (Number.isFinite(envVal) && envVal >= 50) return envVal;
  return 10000; // 10s per step by default for smooth live demo
}

export function advanceOrderStatus(orderId: string): Order | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId) as OrderRow | undefined;
  if (!row) return null;

  const currentStatus = row.status as OrderStatus;
  if (currentStatus === "DELIVERED" || currentStatus === "CANCELLED") {
    cancelOrderTimer(orderId);
    return mapOrderRow(row);
  }

  const orderSequence: OrderStatus[] = [
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ];
  const idx = orderSequence.indexOf(currentStatus);
  if (idx === -1 || idx >= orderSequence.length - 1) {
    cancelOrderTimer(orderId);
    return mapOrderRow(row);
  }

  const next = LIFECYCLE_FLOW[idx];
  const nowIso = new Date().toISOString();
  const timeline = JSON.parse(row.timeline_json || "[]") as OrderStatusEvent[];
  timeline.push({ status: next.status, timestamp: nowIso, note: next.note });

  const remainingEta =
    next.status === "DELIVERED"
      ? 0
      : next.status === "OUT_FOR_DELIVERY"
        ? Math.max(4, Math.round(row.eta_minutes * 0.35))
        : next.status === "PREPARING"
          ? Math.max(8, Math.round(row.eta_minutes * 0.65))
          : row.eta_minutes;

  db.prepare(
    "UPDATE orders SET status = ?, eta_minutes = ?, timeline_json = ?, updated_at = ? WHERE id = ?",
  ).run(next.status, remainingEta, JSON.stringify(timeline), nowIso, orderId);

  const updatedRow = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId) as unknown as OrderRow;
  const updated = mapOrderRow(updatedRow);
  eventBus.emitOrderUpdate(updated);
  return updated;
}

export function startOrderLifecycle(orderId: string): void {
  cancelOrderTimer(orderId);
  const stepMs = getStepDelayMs();

  const scheduleNext = () => {
    const timer = setTimeout(() => {
      activeTimers.delete(orderId);
      const updated = advanceOrderStatus(orderId);
      if (updated && updated.status !== "DELIVERED" && updated.status !== "CANCELLED") {
        scheduleNext();
      }
    }, stepMs);
    timer.unref?.();
    activeTimers.set(orderId, timer);
  };

  scheduleNext();
}

export function cancelOrderTimer(orderId: string): void {
  const existing = activeTimers.get(orderId);
  if (existing) {
    clearTimeout(existing);
    activeTimers.delete(orderId);
  }
}

export function stopAllOrderTimers(): void {
  for (const timer of activeTimers.values()) {
    clearTimeout(timer);
  }
  activeTimers.clear();
}

export function resumePendingOrders(): number {
  const db = getDb();
  const rows = db
    .prepare("SELECT id FROM orders WHERE status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')")
    .all() as unknown as Array<{ id: string }>;
  for (const r of rows) {
    startOrderLifecycle(r.id);
  }
  return rows.length;
}
