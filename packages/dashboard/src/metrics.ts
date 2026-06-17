/** Pure derivations from the receipt stream — KPIs, tool mix, time series, settlements. */

import type { ReceiptView } from "./gateway-api.ts";

export interface Kpis {
  totalCalls: number;
  volume: bigint;
  settledVolume: bigint;
  pendingVolume: bigint;
  pendingCount: number;
  settledCount: number;
  avgPerCall: bigint;
  callsPerMin: number;
  agents: number;
  providers: number;
  tools: number;
}

export function computeKpis(receipts: ReceiptView[]): Kpis {
  let volume = 0n;
  let settledVolume = 0n;
  let pendingCount = 0;
  const agents = new Set<string>();
  const providers = new Set<string>();
  const tools = new Set<string>();
  for (const r of receipts) {
    const amt = BigInt(r.amount);
    volume += amt;
    if (r.settled) settledVolume += amt;
    else pendingCount++;
    agents.add(r.agent.toLowerCase());
    providers.add(r.provider.toLowerCase());
    tools.add(r.toolName);
  }
  const totalCalls = receipts.length;
  return {
    totalCalls,
    volume,
    settledVolume,
    pendingVolume: volume - settledVolume,
    pendingCount,
    settledCount: totalCalls - pendingCount,
    avgPerCall: totalCalls > 0 ? volume / BigInt(totalCalls) : 0n,
    callsPerMin: ratePerMin(receipts),
    agents: agents.size,
    providers: providers.size,
    tools: tools.size,
  };
}

/** Calls per minute over the observed window (min..max timestamp). */
function ratePerMin(receipts: ReceiptView[]): number {
  if (receipts.length < 2) return receipts.length;
  let min = Infinity;
  let max = -Infinity;
  for (const r of receipts) {
    if (r.at < min) min = r.at;
    if (r.at > max) max = r.at;
  }
  const minutes = Math.max((max - min) / 60, 1 / 60);
  return receipts.length / minutes;
}

export interface ToolStat {
  tool: string;
  calls: number;
  volume: bigint;
  share: number; // 0..1 of total volume
}

export function toolBreakdown(receipts: ReceiptView[]): ToolStat[] {
  const map = new Map<string, { calls: number; volume: bigint }>();
  let total = 0n;
  for (const r of receipts) {
    const amt = BigInt(r.amount);
    total += amt;
    const e = map.get(r.toolName) ?? { calls: 0, volume: 0n };
    e.calls++;
    e.volume += amt;
    map.set(r.toolName, e);
  }
  return [...map.entries()]
    .map(([tool, e]) => ({ tool, calls: e.calls, volume: e.volume, share: total > 0n ? Number(e.volume) / Number(total) : 0 }))
    .sort((a, b) => Number(b.volume - a.volume));
}

export interface TimeBucket {
  t: number; // bucket start (unix sec)
  vol: number; // volume in this bucket (base units)
  cum: number; // cumulative volume up to and including this bucket
}

/** Bucket receipts into `buckets` equal time slices; returns per-slice + cumulative volume. */
export function spendSeries(receipts: ReceiptView[], buckets = 48): TimeBucket[] {
  if (receipts.length === 0) return [];
  let min = Infinity;
  let max = -Infinity;
  for (const r of receipts) {
    if (r.at < min) min = r.at;
    if (r.at > max) max = r.at;
  }
  const span = Math.max(max - min, 1);
  const width = span / buckets;
  const out: TimeBucket[] = Array.from({ length: buckets }, (_, i) => ({ t: Math.floor(min + i * width), vol: 0, cum: 0 }));
  for (const r of receipts) {
    const idx = Math.min(buckets - 1, Math.floor((r.at - min) / width));
    out[idx]!.vol += Number(r.amount);
  }
  let cum = 0;
  for (const b of out) {
    cum += b.vol;
    b.cum = cum;
  }
  return out;
}

export interface DerivedSettlement {
  txHash: string;
  provider: string;
  count: number;
  total: bigint;
  at: number;
}

/** Reconstruct settlement events by grouping settled receipts on their settleTx. */
export function deriveSettlements(receipts: ReceiptView[]): DerivedSettlement[] {
  const map = new Map<string, DerivedSettlement>();
  for (const r of receipts) {
    if (!r.settled || !r.settleTx) continue;
    const e = map.get(r.settleTx) ?? { txHash: r.settleTx, provider: r.provider, count: 0, total: 0n, at: 0 };
    e.count++;
    e.total += BigInt(r.amount);
    if (r.at > e.at) e.at = r.at;
    map.set(r.settleTx, e);
  }
  return [...map.values()].sort((a, b) => b.at - a.at);
}

export interface ProviderSlice {
  provider: string;
  volume: bigint;
  calls: number;
  share: number;
}

/** Revenue split per provider (for the donut). */
export function providerSplit(receipts: ReceiptView[]): ProviderSlice[] {
  // Key on lowercased address: SSE-delivered receipts may carry mixed-case provider
  // while ledger-fetched rows are lowercased — without this they'd split into dupes.
  const map = new Map<string, { volume: bigint; calls: number }>();
  let total = 0n;
  for (const r of receipts) {
    const amt = BigInt(r.amount);
    total += amt;
    const key = r.provider.toLowerCase();
    const e = map.get(key) ?? { volume: 0n, calls: 0 };
    e.volume += amt;
    e.calls++;
    map.set(key, e);
  }
  return [...map.entries()]
    .map(([provider, e]) => ({ provider, volume: e.volume, calls: e.calls, share: total > 0n ? Number(e.volume) / Number(total) : 0 }))
    .sort((a, b) => Number(b.volume - a.volume));
}

/** Per-bucket call counts over the window (throughput sparkline). */
export function throughputSeries(receipts: ReceiptView[], buckets = 40): number[] {
  if (receipts.length === 0) return [];
  let min = Infinity;
  let max = -Infinity;
  for (const r of receipts) {
    if (r.at < min) min = r.at;
    if (r.at > max) max = r.at;
  }
  const width = Math.max((max - min) / buckets, 1);
  const out = new Array(buckets).fill(0);
  for (const r of receipts) out[Math.min(buckets - 1, Math.floor((r.at - min) / width))]++;
  return out;
}

export interface GasSaved {
  calls: number;
  txs: number;
  saved: number;
}

/** On-chain txs saved: settled calls collapsed into a handful of settlement txs. */
export function gasSaved(receipts: ReceiptView[], settlementTxs: number): GasSaved {
  const settledCalls = receipts.filter((r) => r.settled).length;
  return { calls: settledCalls, txs: settlementTxs, saved: Math.max(0, settledCalls - settlementTxs) };
}

/** Compact integer formatting (1.2k, 3.4M). */
export function compact(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}
