/**
 * Wires the ledger + payment gate + dashboard API into the running gateway.
 * M2 stub: returns null (gateway runs as a pure proxy). Replaced in M3/M5.
 */

import type { Express } from "express";
import type { PaymentGate } from "./payment-gate.js";
import type { ToolRegistry } from "./tool-registry.js";

export interface GatewayRuntime {
  gate: PaymentGate;
  mountDashboardApi(app: Express): void;
}

export async function tryBuildLedgerGate(_registry: ToolRegistry): Promise<GatewayRuntime | null> {
  return null;
}
