/** In-process pub/sub for live gateway events (consumed by the dashboard SSE stream). */

import { EventEmitter } from "node:events";

export type ArcMeterEvent =
  | { type: "deposit"; agent: string; amount: string; at: number }
  | {
      type: "receipt";
      agent: string;
      provider: string;
      toolName: string;
      nonce: string;
      amount: string;
      at: number;
    }
  | { type: "low_balance"; agent: string; available: string; deposited: string; ratio: number; at: number }
  | { type: "settled"; provider: string; txHash: string; count: number; total: string; at: number }
  | {
      type: "rejected";
      code: string;
      message: string;
      agent: string;
      toolName: string;
      at: number;
    };

export class EventHub {
  private readonly ee = new EventEmitter();

  constructor() {
    this.ee.setMaxListeners(0);
  }

  publish(event: ArcMeterEvent): void {
    this.ee.emit("event", event);
  }

  /** Subscribe to all events. Returns an unsubscribe function. */
  subscribe(fn: (event: ArcMeterEvent) => void): () => void {
    this.ee.on("event", fn);
    return () => this.ee.off("event", fn);
  }
}
