/** Thin client for the gateway dashboard API + SSE event stream. */

export interface GatewayConfig {
  chainId: number;
  escrowAddress: string;
  usdcAddress: string;
  explorerUrl: string;
  provider: string;
  explorerTxBase: string;
}

export interface ReceiptView {
  agent: string;
  provider: string;
  toolName: string;
  nonce: string;
  amount: string;
  amountDisplay: string;
  settled: boolean;
  settleTx: string | null;
  at: number;
}

export type ArcMeterEvent =
  | { type: "deposit"; agent: string; amount: string; at: number }
  | { type: "receipt"; agent: string; provider: string; toolName: string; nonce: string; amount: string; at: number }
  | { type: "low_balance"; agent: string; available: string; deposited: string; ratio: number; at: number }
  | { type: "settled"; provider: string; txHash: string; count: number; total: string; at: number }
  | { type: "rejected"; code: string; message: string; agent: string; toolName: string; at: number };

export interface RejectionView {
  code: string;
  message: string;
  agent: string;
  toolName: string;
  at: number;
}

export async function fetchRejections(): Promise<RejectionView[]> {
  const { rejections } = await (await fetch("/api/rejections")).json();
  return rejections;
}

export interface SettlementView {
  provider: string;
  txHash: string;
  count: number;
  total: string;
  totalDisplay: string;
  explorerUrl: string | null;
}

export interface AgentView {
  agent: string;
  deposited: string;
  spent: string;
  available: string;
  depositedDisplay: string;
  spentDisplay: string;
  availableDisplay: string;
  ratio: number;
}

export async function fetchAgents(): Promise<AgentView[]> {
  const { agents } = await (await fetch("/api/agents")).json();
  return agents;
}

export async function fetchConfig(): Promise<GatewayConfig> {
  return (await fetch("/api/config")).json();
}

export async function fetchReceipts(): Promise<ReceiptView[]> {
  const { receipts } = await (await fetch("/api/receipts?limit=500")).json();
  return receipts;
}

export async function fetchBalance(agent: string) {
  return (await fetch(`/api/balance/${agent}`)).json() as Promise<{
    deposited: string;
    spent: string;
    available: string;
  }>;
}

export async function triggerSettle(): Promise<SettlementView[]> {
  const res = await fetch("/api/settle", { method: "POST" });
  if (!res.ok) throw new Error((await res.json()).error ?? "settle failed");
  return (await res.json()).settlements;
}

export function subscribeEvents(onEvent: (e: ArcMeterEvent) => void): () => void {
  const es = new EventSource("/api/events");
  es.onmessage = (msg) => {
    try {
      onEvent(JSON.parse(msg.data));
    } catch {
      /* ignore keep-alives */
    }
  };
  return () => es.close();
}

/** Common data-origin contract: a live gateway (remote) or the in-browser mock engine. */
export interface DataSource {
  config(): Promise<GatewayConfig>;
  getReceipts(): Promise<ReceiptView[]>;
  getAgents(): Promise<AgentView[]>;
  getRejections(): Promise<RejectionView[]>;
  subscribe(cb: (e: ArcMeterEvent) => void): () => void;
  settle(): Promise<{ txHash: string } | null>;
}

/** Gateway-backed source (local dev with `pnpm gateway`). */
export const remoteSource: DataSource = {
  config: fetchConfig,
  getReceipts: fetchReceipts,
  getAgents: fetchAgents,
  getRejections: fetchRejections,
  subscribe: subscribeEvents,
  settle: async () => {
    const r = await triggerSettle();
    return r[0] ? { txHash: r[0].txHash } : null;
  },
};

/**
 * True only if a live gateway answers /api/config with real JSON config. Static
 * hosts (Vercel SPA fallback) return index.html with 200 for unknown paths, so we
 * must verify the content-type + payload — not just res.ok — or we'd false-positive.
 */
export async function detectGateway(): Promise<boolean> {
  try {
    const res = await fetch("/api/config", { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return false;
    if (!(res.headers.get("content-type") ?? "").includes("application/json")) return false;
    const data = (await res.json()) as { chainId?: unknown };
    return typeof data.chainId === "number";
  } catch {
    return false;
  }
}

/** Format 6-decimal USDC base units (string/bigint) to a "$x.xx" display. */
export function formatUsdc(baseUnits: string | bigint): string {
  const n = typeof baseUnits === "bigint" ? baseUnits : BigInt(baseUnits || "0");
  const whole = n / 1_000_000n;
  const frac = (n % 1_000_000n).toString().padStart(6, "0").slice(0, 4);
  return `$${whole}.${frac}`;
}
