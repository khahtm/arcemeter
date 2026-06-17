/**
 * In-browser mock engine — lets the dashboard run fully standalone (e.g. on Vercel)
 * with no gateway. Mirrors the server's mock-seed + mock-scenario: it seeds a rich
 * historical dataset, then drives a live event stream (receipts / deposits / gated
 * rejections / settlements) so the terminal looks identical to the gateway-backed run.
 *
 * Exposes the same DataSource shape the dashboard's remote path uses, so the UI and
 * metrics are unchanged — only the data origin differs.
 */

import type {
  AgentView,
  ArcMeterEvent,
  GatewayConfig,
  ReceiptView,
  RejectionView,
} from "./gateway-api.ts";
import { formatUsdc } from "./gateway-api.ts";

const PROVIDERS = [
  "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  "0x70b1a2C9b7f3D44Ee1c2C5A0E9b1aF6512cD3401",
  "0x9A7e4C2f0B5D6e1842aF3c0E5b9D7c8A12345678",
];
const TOOLS = [
  { name: "premium_search", model: "per_call", amount: 1000, provider: 0 },
  { name: "summarize", model: "per_unit", amount: 10, provider: 0 },
  { name: "embeddings", model: "per_call", amount: 500, provider: 1 },
  { name: "rerank", model: "per_call", amount: 2000, provider: 1 },
  { name: "web_fetch", model: "per_call", amount: 800, provider: 2 },
  { name: "code_exec", model: "per_call", amount: 5000, provider: 2 },
  { name: "image_gen", model: "per_call", amount: 8000, provider: 0 },
] as const;
const AGENTS = [
  "0xA11ce0000000000000000000000000000000B0b1",
  "0xB0b2000000000000000000000000000000000C0c2",
  "0xC0c3000000000000000000000000000000000D0d3",
  "0xD0d4000000000000000000000000000000000E0e4",
  "0xE0e5000000000000000000000000000000000F0f5",
];
const REJECTIONS = [
  { code: "INSUFFICIENT_BALANCE", msg: () => "escrow below authorized maxAmount — top-up required" },
  { code: "POLICY_PER_CALL_EXCEEDED", msg: (t: string) => `${t} maxAmount exceeds per-call cap $0.10` },
  { code: "POLICY_DAILY_CAP_EXCEEDED", msg: () => "daily spend cap $5.00 reached for agent" },
  { code: "NONCE_REUSED", msg: () => "nonce already consumed — replay blocked" },
  { code: "EXPIRED", msg: () => "authorization deadline has passed" },
];

const CONFIG: GatewayConfig = {
  chainId: 5042002,
  escrowAddress: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  usdcAddress: "0x3600000000000000000000000000000000000000",
  explorerUrl: "https://testnet.arcscan.app",
  provider: PROVIDERS[0]!,
  explorerTxBase: "https://testnet.arcscan.app/tx/",
};

const pick = <T>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)]!;
const nowSec = () => Math.floor(Date.now() / 1000);
let hashCounter = 1;
function fakeHash(): string {
  const h = (hashCounter++ * 2654435761) >>> 0;
  return "0x" + h.toString(16).padStart(8, "0").repeat(8).slice(0, 64);
}

export class MockEngine {
  private receipts: ReceiptView[] = [];
  private balances = new Map<string, { deposited: bigint; spent: bigint }>();
  private rejections: RejectionView[] = [];
  private subs = new Set<(e: ArcMeterEvent) => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private settleTimer: ReturnType<typeof setInterval> | null = null;
  private tick = 0;

  constructor() {
    this.seed();
  }

  // ---- DataSource interface ----
  config = async (): Promise<GatewayConfig> => CONFIG;
  getReceipts = async (): Promise<ReceiptView[]> => this.receipts.slice(0, 500);
  getAgents = async (): Promise<AgentView[]> => this.agentViews();
  getRejections = async (): Promise<RejectionView[]> => this.rejections.slice(0, 80);

  subscribe = (cb: (e: ArcMeterEvent) => void): (() => void) => {
    this.subs.add(cb);
    if (!this.timer) this.start();
    return () => this.subs.delete(cb);
  };

  settle = async (): Promise<{ txHash: string } | null> => this.settleAll();

  // ---- internals ----
  private emit(e: ArcMeterEvent): void {
    for (const cb of this.subs) cb(e);
  }

  private bal(agent: string): { deposited: bigint; spent: bigint } {
    const k = agent.toLowerCase();
    let b = this.balances.get(k);
    if (!b) {
      b = { deposited: 0n, spent: 0n };
      this.balances.set(k, b);
    }
    return b;
  }

  private credit(agent: string, amount: bigint): void {
    this.bal(agent).deposited += amount;
  }

  private addReceipt(agent: string, tool: (typeof TOOLS)[number], at: number, settled: boolean, settleTx: string | null): void {
    const units = tool.model === "per_unit" ? 8 + Math.floor(Math.random() * 220) : 1;
    const amount = BigInt(tool.amount * units);
    this.bal(agent).spent += amount;
    this.receipts.unshift({
      agent,
      provider: PROVIDERS[tool.provider]!,
      toolName: tool.name,
      nonce: String(hashCounter++ * 7919),
      amount: amount.toString(),
      amountDisplay: formatUsdc(amount),
      settled,
      settleTx,
      at,
    });
  }

  private seed(): void {
    const now = nowSec();
    const N = 320;
    const window = 3 * 3600;
    const batchTx = new Map<number, string>();
    for (let i = 0; i < N; i++) {
      const tool = TOOLS[Math.floor(Math.random() * TOOLS.length)]!;
      const agent = pick(AGENTS);
      const frac = i / N;
      const at = now - Math.floor((1 - frac) * window) - Math.floor(Math.random() * 30);
      const pending = frac > 0.82;
      let tx: string | null = null;
      if (!pending) {
        const batch = Math.floor(frac * 6);
        if (!batchTx.has(batch)) batchTx.set(batch, fakeHash());
        tx = batchTx.get(batch)!;
      }
      this.addReceipt(agent, tool, at, !pending, tx);
    }
    // fund each agent comfortably above its spend
    for (const agent of AGENTS) {
      const b = this.bal(agent);
      this.credit(agent, b.spent + 200_000n + BigInt(Math.floor(Math.random() * 600_000)));
    }
    this.receipts.sort((a, b) => b.at - a.at);
  }

  private start(): void {
    this.timer = setInterval(() => this.runTick(), 1100);
    this.settleTimer = setInterval(() => this.settleAll(), 30_000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.settleTimer) clearInterval(this.settleTimer);
    this.timer = this.settleTimer = null;
  }

  private runTick(): void {
    const wave = 0.5 + 0.5 * Math.sin(this.tick / 9);
    const events = 1 + Math.round(wave * 2);
    this.tick++;
    for (let i = 0; i < events; i++) {
      const roll = Math.random();
      if (roll < 0.1) this.doReject();
      else if (roll < 0.16) this.doDeposit();
      else this.doReceipt();
    }
  }

  private doReceipt(): void {
    const tool = TOOLS[Math.floor(Math.random() * TOOLS.length)]!;
    const agent = pick(AGENTS);
    const units = tool.model === "per_unit" ? 8 + Math.floor(Math.random() * 220) : 1;
    const amount = BigInt(tool.amount * units);
    const b = this.bal(agent);
    if (b.deposited - b.spent < amount) {
      this.credit(agent, 500_000n);
      this.emit({ type: "deposit", agent, amount: "500000", at: nowSec() });
    }
    const at = nowSec();
    this.addReceipt(agent, tool, at, false, null);
    this.emit({ type: "receipt", agent, provider: PROVIDERS[tool.provider]!, toolName: tool.name, nonce: String(hashCounter), amount: amount.toString(), at });
    const after = this.bal(agent);
    if (after.deposited > 0n && Number(after.deposited - after.spent) / Number(after.deposited) < 0.2) {
      this.emit({ type: "low_balance", agent, available: (after.deposited - after.spent).toString(), deposited: after.deposited.toString(), ratio: Number(after.deposited - after.spent) / Number(after.deposited), at });
    }
    if (this.receipts.length > 600) this.receipts.length = 600;
  }

  private doDeposit(): void {
    const agent = pick(AGENTS);
    const amount = 250_000n + BigInt(Math.floor(Math.random() * 500_000));
    this.credit(agent, amount);
    this.emit({ type: "deposit", agent, amount: amount.toString(), at: nowSec() });
  }

  private doReject(): void {
    const r = REJECTIONS[Math.floor(Math.random() * REJECTIONS.length)]!;
    const tool = TOOLS[Math.floor(Math.random() * TOOLS.length)]!;
    const agent = pick(AGENTS);
    const rec: RejectionView = { code: r.code, message: r.msg(tool.name), agent, toolName: tool.name, at: nowSec() };
    this.rejections.unshift(rec);
    if (this.rejections.length > 120) this.rejections.pop();
    this.emit({ type: "rejected", ...rec });
  }

  private settleAll(): { txHash: string } | null {
    const pending = this.receipts.filter((r) => !r.settled);
    if (pending.length === 0) return null;
    const tx = fakeHash();
    for (const r of pending) {
      r.settled = true;
      r.settleTx = tx;
    }
    const total = pending.reduce((n, r) => n + BigInt(r.amount), 0n);
    this.emit({ type: "settled", provider: CONFIG.provider, txHash: tx, count: pending.length, total: total.toString(), at: nowSec() });
    return { txHash: tx };
  }

  private agentViews(): AgentView[] {
    return [...this.balances.entries()]
      .map(([agent, b]) => {
        const available = b.deposited - b.spent;
        return {
          agent,
          deposited: b.deposited.toString(),
          spent: b.spent.toString(),
          available: available.toString(),
          depositedDisplay: formatUsdc(b.deposited),
          spentDisplay: formatUsdc(b.spent),
          availableDisplay: formatUsdc(available),
          ratio: b.deposited > 0n ? Number(available) / Number(b.deposited) : 1,
        };
      })
      .sort((a, b) => Number(BigInt(b.spent) - BigInt(a.spent)));
  }
}
