/**
 * PaymentGate — the seam between the MCP transport layer and ArcMeter's
 * ledger/authorization logic. M2 runs with no gate (pure proxy). M3 plugs in
 * the LedgerPaymentGate which verifies signatures, checks balance + policy,
 * records receipts, and debits the ledger.
 */

import type { CallAuthorization } from "@arcmeter/shared";
import type { Hex } from "viem";
import type { MeteredTool } from "./tool-registry.js";
import type { UpstreamResult } from "./upstream-adapter.js";

export interface PreAuthorizeContext {
  tool: MeteredTool;
  auth: CallAuthorization;
  signature: Hex;
}

export interface SettleLocalContext extends PreAuthorizeContext {
  result: UpstreamResult;
}

export interface PaymentGate {
  /** Verify + gate BEFORE forwarding upstream. Throw PaymentError to reject. */
  preAuthorize(ctx: PreAuthorizeContext): Promise<void>;
  /** After a successful upstream call: compute charge, persist receipt, debit ledger. */
  settleLocal(ctx: SettleLocalContext): Promise<{ actualAmount: bigint }>;
}

export type PaymentErrorCode =
  | "MISSING_AUTHORIZATION"
  | "INVALID_SIGNATURE"
  | "AUTH_MISMATCH"
  | "EXPIRED"
  | "NONCE_REUSED"
  | "INSUFFICIENT_BALANCE"
  | "POLICY_PER_CALL_EXCEEDED"
  | "POLICY_DAILY_CAP_EXCEEDED"
  | "TOOL_NOT_ALLOWED";

/** Structured rejection the gateway turns into an MCP error with a top-up signal. */
export class PaymentError extends Error {
  constructor(
    readonly code: PaymentErrorCode,
    message: string,
    readonly detail: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "PaymentError";
  }
}
