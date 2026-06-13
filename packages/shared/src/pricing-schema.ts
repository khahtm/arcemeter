/**
 * Pricing metadata attached to MCP tools via the `_meta` extension.
 * This is ArcMeter's core differentiator: the price lives in the tool schema,
 * so an agent sees it on `tools/list` BEFORE deciding to call.
 */

import { type Address, isAddress } from "viem";

/** The `_meta` key under which pricing is published on every metered tool. */
export const PRICING_META_KEY = "io.arcmeter/pricing";

export type PricingModel = "per_call" | "per_unit";
export type PricingUnit = "call" | "token" | "mb" | "ms";

export interface ToolPricing {
  model: PricingModel;
  /** USDC base units (6 decimals) as a decimal string, e.g. "1000" = $0.001. */
  amount: string;
  unit: PricingUnit;
  currency: "USDC";
  /** Provider payout address. */
  provider: Address;
}

/** The shape the gateway embeds under tool._meta. */
export interface PricingMeta {
  [PRICING_META_KEY]: ToolPricing;
}

export function makePricingMeta(p: ToolPricing): PricingMeta {
  validatePricing(p);
  return { [PRICING_META_KEY]: p };
}

export function readPricingMeta(meta: unknown): ToolPricing | null {
  if (!meta || typeof meta !== "object") return null;
  const p = (meta as Record<string, unknown>)[PRICING_META_KEY];
  if (!p || typeof p !== "object") return null;
  try {
    validatePricing(p as ToolPricing);
    return p as ToolPricing;
  } catch {
    return null;
  }
}

export function validatePricing(p: ToolPricing): void {
  if (p.model !== "per_call" && p.model !== "per_unit") {
    throw new Error(`pricing.model must be per_call|per_unit, got ${p.model}`);
  }
  if (!/^\d+$/.test(p.amount)) {
    throw new Error(`pricing.amount must be integer base-unit string, got "${p.amount}"`);
  }
  if (BigInt(p.amount) <= 0n) {
    throw new Error(`pricing.amount must be > 0`);
  }
  if (!["call", "token", "mb", "ms"].includes(p.unit)) {
    throw new Error(`pricing.unit invalid: ${p.unit}`);
  }
  if (p.currency !== "USDC") {
    throw new Error(`pricing.currency must be USDC, got ${p.currency}`);
  }
  if (!isAddress(p.provider)) {
    throw new Error(`pricing.provider is not a valid address: ${p.provider}`);
  }
}
