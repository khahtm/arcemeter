/**
 * LedgerPaymentGate — the M3 heart. On every call:
 *   preAuthorize: verify the agent's EIP-712 signature, match tool/provider,
 *     check deadline, nonce freshness, spending policy, and ledger balance.
 *   settleLocal:  compute the actual charge, persist a Receipt, debit the ledger.
 *
 * Charges are bounded by the agent's signed maxAmount (capped) and never exceed it,
 * mirroring the on-chain Escrow.settle() invariant.
 */

import {
  type CallAuthorization,
  chargeForUnits,
  toolIdFromName,
  verifyCallAuthorization,
} from "@arcmeter/shared";
import { type Address, type Hex, keccak256, stringToHex } from "viem";
import { Ledger, type ReceiptRow } from "./ledger.js";
import { PaymentError, type PaymentErrorCode, type PaymentGate, type PreAuthorizeContext, type SettleLocalContext } from "./payment-gate.js";

export interface PolicyConfig {
  perCallMax: bigint;
  dailyCap: bigint;
}

export interface GateEvents {
  onReceipt?: (r: ReceiptRow) => void;
  onLowBalance?: (info: { agent: Address; available: bigint; deposited: bigint; ratio: number }) => void;
  /** Fired when preAuthorize blocks a call before it ever runs (the gating story). */
  onReject?: (info: { code: string; message: string; agent: Address; toolName: string; detail?: Record<string, unknown> }) => void;
}

export interface LedgerGateOptions {
  ledger: Ledger;
  chainId: number;
  escrowAddress: Address;
  policy: PolicyConfig;
  lowBalanceThreshold: number; // e.g. 0.20
  now?: () => number; // unix seconds; injectable for tests
  events?: GateEvents;
}

export class LedgerPaymentGate implements PaymentGate {
  constructor(private readonly opts: LedgerGateOptions) {}

  private now(): number {
    return this.opts.now ? this.opts.now() : Math.floor(Date.now() / 1000);
  }

  /** Emit the gating signal, then throw — so the dashboard sees blocked-before-execution. */
  private reject(toolName: string, agent: Address, code: PaymentErrorCode, message: string, detail?: Record<string, unknown>): never {
    this.opts.events?.onReject?.({ code, message, agent, toolName, detail });
    throw new PaymentError(code, message, detail);
  }

  async preAuthorize(ctx: PreAuthorizeContext): Promise<void> {
    const { tool, auth, signature } = ctx;
    const { ledger, policy, chainId, escrowAddress } = this.opts;

    // 1. authorization must match the tool being called and its provider
    if (auth.toolId !== toolIdFromName(tool.name)) {
      this.reject(tool.name, auth.agent, "AUTH_MISMATCH", "Authorization toolId does not match tool", {
        expected: toolIdFromName(tool.name),
        got: auth.toolId,
      });
    }
    if (auth.provider.toLowerCase() !== tool.pricing.provider.toLowerCase()) {
      this.reject(tool.name, auth.agent, "AUTH_MISMATCH", "Authorization provider does not match tool pricing");
    }

    // 2. deadline
    if (auth.deadline < BigInt(this.now())) {
      this.reject(tool.name, auth.agent, "EXPIRED", "Authorization deadline has passed");
    }

    // 3. signature (binds agent, amount, nonce, deadline to ArcMeter + chain + escrow).
    //    viem throws on a malformed signature — treat any failure as invalid, not a crash.
    let ok = false;
    try {
      ok = await verifyCallAuthorization(auth, signature, chainId, escrowAddress);
    } catch {
      ok = false;
    }
    if (!ok) this.reject(tool.name, auth.agent, "INVALID_SIGNATURE", "EIP-712 signature does not recover to agent");

    // 4. replay
    if (ledger.nonceUsed(auth.agent, auth.nonce)) {
      this.reject(tool.name, auth.agent, "NONCE_REUSED", "Nonce already consumed", { nonce: auth.nonce.toString() });
    }

    // 5. per-call policy (worst case = signed maxAmount)
    if (auth.maxAmount > policy.perCallMax) {
      this.reject(tool.name, auth.agent, "POLICY_PER_CALL_EXCEEDED", "maxAmount exceeds per-call policy", {
        maxAmount: auth.maxAmount.toString(),
        perCallMax: policy.perCallMax.toString(),
      });
    }

    // 6. daily cap (UTC day), conservatively counting maxAmount
    const dayStart = startOfUtcDay(this.now());
    const spentToday = ledger.spentSince(auth.agent, dayStart);
    if (spentToday + auth.maxAmount > policy.dailyCap) {
      this.reject(tool.name, auth.agent, "POLICY_DAILY_CAP_EXCEEDED", "Daily spend cap would be exceeded", {
        spentToday: spentToday.toString(),
        dailyCap: policy.dailyCap.toString(),
      });
    }

    // 7. balance — worst case the call could cost maxAmount
    const bal = ledger.getBalance(auth.agent);
    if (bal.available < auth.maxAmount) {
      this.reject(tool.name, auth.agent, "INSUFFICIENT_BALANCE", "Escrow balance below authorized maxAmount", {
        available: bal.available.toString(),
        required: auth.maxAmount.toString(),
        topUpNeeded: (auth.maxAmount - bal.available).toString(),
      });
    }
  }

  async settleLocal(ctx: SettleLocalContext): Promise<{ actualAmount: bigint }> {
    const { tool, auth, signature, result } = ctx;
    const { ledger, events, lowBalanceThreshold } = this.opts;

    const actualAmount = this.computeCharge(tool, auth, result.unitsConsumed);
    const resultHash = keccak256(stringToHex(JSON.stringify(result.content ?? null)));

    const receipt: ReceiptRow = {
      agent: auth.agent,
      nonce: auth.nonce,
      provider: auth.provider,
      toolId: auth.toolId,
      toolName: tool.name,
      maxAmount: auth.maxAmount,
      actualAmount,
      deadline: auth.deadline,
      signature,
      resultHash,
      createdAt: this.now(),
      settled: false,
      settleTx: null,
    };
    ledger.recordReceipt(receipt);
    events?.onReceipt?.(receipt);

    // low-balance signal
    const bal = ledger.getBalance(auth.agent);
    if (bal.deposited > 0n) {
      const ratio = Number(bal.available) / Number(bal.deposited);
      if (ratio < lowBalanceThreshold) {
        events?.onLowBalance?.({
          agent: auth.agent,
          available: bal.available,
          deposited: bal.deposited,
          ratio,
        });
      }
    }

    return { actualAmount };
  }

  /** per_call = fixed amount; per_unit = amount * unitsConsumed, capped at the signed maxAmount. */
  private computeCharge(
    tool: { pricing: { model: string; amount: string } },
    auth: CallAuthorization,
    unitsConsumed: number | undefined,
  ): bigint {
    const base = BigInt(tool.pricing.amount);
    let charge: bigint;
    if (tool.pricing.model === "per_unit") {
      const units = unitsConsumed ?? 0;
      charge = chargeForUnits(base, units);
    } else {
      charge = base;
    }
    // never charge above the agent's signed ceiling (on-chain settle enforces the same)
    return charge > auth.maxAmount ? auth.maxAmount : charge;
  }
}

function startOfUtcDay(nowUnix: number): number {
  return Math.floor(nowUnix / 86400) * 86400;
}

export type { ReceiptRow } from "./ledger.js";
export { Ledger } from "./ledger.js";
