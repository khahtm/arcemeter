/**
 * Seeds the mock ledger with a rich, realistic dataset so the dashboard looks
 * like a live product the moment it opens: several agents with funded escrows,
 * a spread of tools, and hundreds of receipts over the last few hours — most
 * already net-settled into a handful of settlement txs, the newest still pending.
 *
 * Deterministic (seeded PRNG) so screenshots/demos are reproducible. Only runs in
 * ARCMETER_MOCK mode; writes straight to the ledger (the gate is bypassed by design
 * for historical seed rows — live calls still go through full signature verification).
 */

import { toolIdFromName } from "@arcmeter/shared";
import { keccak256, stringToHex, type Address, type Hex } from "viem";
import type { Ledger, ReceiptRow } from "./ledger.js";

export interface SeedTool {
  name: string;
  model: "per_call" | "per_unit";
  amount: bigint; // base units (per call, or per unit for per_unit)
  provider: Address;
}

// Three providers so per-tool breakdown + settlements show real variety.
export const PROVIDERS: Address[] = [
  "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  "0x70b1a2C9b7f3D44Ee1c2C5A0E9b1aF6512cD3401",
  "0x9A7e4C2f0B5D6e1842aF3c0E5b9D7c8A12345678",
];

export const TOOLS: SeedTool[] = [
  { name: "premium_search", model: "per_call", amount: 1000n, provider: PROVIDERS[0]! },
  { name: "summarize", model: "per_unit", amount: 10n, provider: PROVIDERS[0]! },
  { name: "embeddings", model: "per_call", amount: 500n, provider: PROVIDERS[1]! },
  { name: "rerank", model: "per_call", amount: 2000n, provider: PROVIDERS[1]! },
  { name: "web_fetch", model: "per_call", amount: 800n, provider: PROVIDERS[2]! },
  { name: "code_exec", model: "per_call", amount: 5000n, provider: PROVIDERS[2]! },
  { name: "image_gen", model: "per_call", amount: 8000n, provider: PROVIDERS[0]! },
];

// Five seeded agents (distinct from the live demo agent, which funds itself at runtime).
export const AGENTS: Address[] = [
  "0xA11ce0000000000000000000000000000000B0b1",
  "0xB0b2000000000000000000000000000000000C0c2",
  "0xC0c3000000000000000000000000000000000D0d3",
  "0xD0d4000000000000000000000000000000000E0e4",
  "0xE0e5000000000000000000000000000000000F0f5",
];

const TOTAL_RECEIPTS = 320;
const WINDOW_SECONDS = 3 * 3600; // spread across the last 3 hours
const SETTLEMENT_BATCHES = 6; // older receipts collapse into this many settlement txs

/** Tiny deterministic PRNG (mulberry32) so the seed is identical every run. */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hex32(label: string): Hex {
  return keccak256(stringToHex(label));
}

export interface SeedResult {
  agents: number;
  receipts: number;
  settledTxs: number;
}

/** Populate `ledger` with the historical dataset. Returns a small summary. */
export function seedMockLedger(ledger: Ledger, nowUnix = Math.floor(Date.now() / 1000)): SeedResult {
  const rng = makeRng(0xa12c_4e7e);
  const pick = <T>(arr: T[]): T => arr[Math.floor(rng() * arr.length)]!;

  // 1. Build receipt rows spread over the window, newest last.
  type Planned = ReceiptRow & { settleBatch: number | null };
  const planned: Planned[] = [];
  let nonceCounter = 1n;

  for (let i = 0; i < TOTAL_RECEIPTS; i++) {
    const tool = pick(TOOLS);
    const agent = pick(AGENTS);
    // weight toward cheaper/common calls
    const units = tool.model === "per_unit" ? 8 + Math.floor(rng() * 240) : 1;
    const actualAmount = tool.model === "per_unit" ? tool.amount * BigInt(units) : tool.amount;
    // timestamps: oldest first; jitter within the window
    const frac = i / TOTAL_RECEIPTS;
    const createdAt = nowUnix - Math.floor((1 - frac) * WINDOW_SECONDS) - Math.floor(rng() * 30);
    // newest ~18% stay pending; older ones are settled into a batch
    const isPending = frac > 0.82;
    const settleBatch = isPending ? null : Math.floor(frac * SETTLEMENT_BATCHES);
    const nonce = nonceCounter++;

    planned.push({
      agent,
      nonce,
      provider: tool.provider,
      toolId: toolIdFromName(tool.name),
      toolName: tool.name,
      maxAmount: actualAmount,
      actualAmount,
      deadline: BigInt(nowUnix + 3600), // future, so pending ones remain settleable
      signature: hex32(`sig:${agent}:${nonce}`),
      resultHash: hex32(`res:${agent}:${nonce}`),
      createdAt,
      settled: false,
      settleTx: null,
      settleBatch,
    });
  }

  // 2. Fund each agent's escrow to comfortably cover its spend (idempotent deposit).
  const spentByAgent = new Map<Address, bigint>();
  for (const r of planned) spentByAgent.set(r.agent, (spentByAgent.get(r.agent) ?? 0n) + r.actualAmount);
  AGENTS.forEach((agent, idx) => {
    const spent = spentByAgent.get(agent) ?? 0n;
    const deposit = spent + 200_000n + BigInt(idx) * 150_000n; // healthy buffer per agent
    ledger.creditDeposit(agent, deposit, hex32(`deposit:${agent}`), 0, BigInt(idx + 1));
  });

  // 3. Insert receipts (debits spend), then mark the settled batches.
  for (const r of planned) ledger.recordReceipt(r);

  // group settled receipts by (provider+batch) -> one settle tx, then per agent.
  const txByBatch = new Map<string, Hex>();
  const byAgentTx = new Map<string, { agent: Address; tx: Hex; nonces: bigint[] }>();
  for (const r of planned) {
    if (r.settleBatch === null) continue;
    const batchKey = `${r.provider}:${r.settleBatch}`;
    let tx = txByBatch.get(batchKey);
    if (!tx) {
      tx = hex32(`settle:${batchKey}`);
      txByBatch.set(batchKey, tx);
    }
    const k = `${r.agent}:${tx}`;
    const entry = byAgentTx.get(k) ?? { agent: r.agent, tx, nonces: [] };
    entry.nonces.push(r.nonce);
    byAgentTx.set(k, entry);
  }
  for (const { agent, tx, nonces } of byAgentTx.values()) ledger.markSettled(agent, nonces, tx);

  return { agents: AGENTS.length, receipts: planned.length, settledTxs: txByBatch.size };
}
