import { EventEmitter } from "node:events";
import type { GroupOrder, Order } from "../shared/types.js";

class TwiggyEventBus extends EventEmitter {
  emitOrderUpdate(order: Order): void {
    this.emit(`order:${order.id}`, order);
    this.emit(`user:${order.user_id}:orders`, order);
  }

  emitGroupUpdate(group: GroupOrder): void {
    this.emit(`group:${group.code}`, group);
  }
}

export const eventBus = new TwiggyEventBus();
eventBus.setMaxListeners(500);
