/**
 * Deterministic defaults for ARCMETER_MOCK mode — lets the full demo run with no
 * keys, no chain, and no Anthropic API key. Addresses/keys are the well-known
 * Anvil test accounts so EIP-712 signatures verify consistently across the
 * separate gateway + agent processes (both resolve the same chainId + escrow).
 *
 * NEVER consulted when ARCMETER_MOCK is off — real .env values take precedence.
 */

import type { Address, Hex } from "viem";

/** USDC ERC-20 (6-dec) — same placeholder the .env.example documents. */
export const MOCK_USDC_ERC20_ADDRESS = "0x3600000000000000000000000000000000000000" as Address;

/** Stand-in escrow address; signatures are domain-bound to this in mock mode. */
export const MOCK_ESCROW_ADDRESS = "0x5FbDB2315678afecb367f032d93F642f64180aa3" as Address;

/** Unused for signing (local accounts sign offline); kept for client construction. */
export const MOCK_RPC_URL = "http://localhost:8545";

/** Anvil account #0 — settler / provider payout address in mock mode. */
export const MOCK_SETTLER_ADDRESS = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" as Address;

/** Anvil account #1 — the demo agent that pays for metered calls. */
export const MOCK_AGENT_PRIVATE_KEY =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
export const MOCK_AGENT_ADDRESS = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as Address;

/** True when ARCMETER_MOCK is set to a truthy value (1/true/yes/on). */
export function isMockEnabled(): boolean {
  return /^(1|true|yes|on)$/i.test(process.env.ARCMETER_MOCK ?? "");
}
