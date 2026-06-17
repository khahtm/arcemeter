/**
 * Auto-play scenario driver for ARCMETER_MOCK mode — the dashboard's heartbeat.
 * On an interval it generates a realistic, self-sustaining event stream so the
 * dashboard looks alive the moment it opens, with no external agent required:
 *
 *   - successful metered calls (debits ledger, emits `receipt`) in traffic waves
 *   - top-ups (emits `deposit`) so escrows never run dry
 *   - GATED rejections (emits `rejected`, never touches the ledger) — the security
 *     story: insufficient balance / policy caps / replay, blocked BEFORE execution
 *   - low-balance warnings when an agent's escrow ratio dips
 *
 * Settlement is left to the SettlementWorker interval (emits `settled`).
 */

import { keccak256, stringToHex, type Address, type Hex } from "viem";
import type { Ledger } from "./ledger.js";
import type { EventHub } from "./event-hub.js";
import { toolIdFromName } from "@arcmeter/shared";
import { AGENTS, TOOLS } from "./mock-seed.js";

export interface RejectionRecord {
  code: string;
  message: string;
  agent: Address;
  toolName: string;
  at: number;
}

const REJECTIONS: { code: string; msg: (tool: string) => string }[] = [
  { code: "INSUFFICIENT_BALANCE", msg: () => "escrow below authorized maxAmount — top-up required" },
  { code: "POLICY_PER_CALL_EXCEEDED", msg: (t) => `${t} maxAmount exceeds per-call cap $0.10` },
  { code: "POLICY_DAILY_CAP_EXCEEDED", msg: () => "daily spend cap $5.00 reached for agent" },
  { code: "NONCE_REUSED", msg: () => "nonce already consumed — replay blocked" },
  { code: "EXPIRED", msg: () => "authorization deadline has passed" },
];

const LOW_BALANCE_RATIO = 0.2;

export class MockScenario {
  private timer: NodeJS.Timeout | null = null;
  private tickCount = 0;
  private nonce = 1_000_000n;
  private readonly rejections: RejectionRecord[] = [];

  constructor(
    private readonly ledger: Ledger,
    private readonly hub: EventHub,
    private readonly intervalMs = 1100,
  ) {}

  start(): void {
    this.timer = setInterval(() => this.tick(), this.intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Recent gated rejections for the security panel (newest first). */
  recentRejections(limit = 60): RejectionRecord[] {
    return this.rejections.slice(0, limit);
  }

  private now(): number {
    return Math.floor(Date.now() / 1000);
  }

  private tick(): void {
    // Traffic wave: 1–3 events per tick following a slow sine.
    const wave = 0.5 + 0.5 * Math.sin(this.tickCount / 9);
    const events = 1 + Math.round(wave * 2);
    this.tickCount++;
    for (let i = 0; i < events; i++) this.emitOne();
  }

  private emitOne(): void {
    const roll = Math.random();
    if (roll < 0.1) return this.emitRejection();
    if (roll < 0.16) return this.emitDeposit();
    this.emitReceipt();
  }

  private emitReceipt(): void {
    const tool = TOOLS[Math.floor(Math.random() * TOOLS.length)]!;
    const agent = AGENTS[Math.floor(Math.random() * AGENTS.length)]!;
    const units = tool.model === "per_unit" ? 8 + Math.floor(Math.random() * 220) : 1;
    const amount = tool.model === "per_unit" ? tool.amount * BigInt(units) : tool.amount;

    // Ensure the agent can cover it; otherwise top up first (and surface a deposit).
    let bal = this.ledger.getBalance(agent);
    if (bal.available < amount) {
      this.creditDeposit(agent, 500_000n);
      bal = this.ledger.getBalance(agent);
    }

    const nonce = this.nonce++;
    this.ledger.recordReceipt({
      agent,
      nonce,
      provider: tool.provider,
      toolId: toolIdFromName(tool.name),
      toolName: tool.name,
      maxAmount: amount,
      actualAmount: amount,
      deadline: BigInt(this.now() + 3600),
      signature: this.hex(`sig:${agent}:${nonce}`),
      resultHash: this.hex(`res:${agent}:${nonce}`),
      createdAt: this.now(),
      settled: false,
      settleTx: null,
    });
    this.hub.publish({
      type: "receipt",
      agent,
      provider: tool.provider,
      toolName: tool.name,
      nonce: nonce.toString(),
      amount: amount.toString(),
      at: this.now(),
    });

    const after = this.ledger.getBalance(agent);
    if (after.deposited > 0n && Number(after.available) / Number(after.deposited) < LOW_BALANCE_RATIO) {
      this.hub.publish({
        type: "low_balance",
        agent,
        available: after.available.toString(),
        deposited: after.deposited.toString(),
        ratio: Number(after.available) / Number(after.deposited),
        at: this.now(),
      });
    }
  }

  private emitDeposit(): void {
    const agent = AGENTS[Math.floor(Math.random() * AGENTS.length)]!;
    this.creditDeposit(agent, 250_000n + BigInt(Math.floor(Math.random() * 500_000)));
  }

  private creditDeposit(agent: Address, amount: bigint): void {
    const tx = this.hex(`deposit:${agent}:${this.nonce++}`);
    this.ledger.creditDeposit(agent, amount, tx, 0, 0n);
    this.hub.publish({ type: "deposit", agent, amount: amount.toString(), at: this.now() });
  }

  private emitRejection(): void {
    const r = REJECTIONS[Math.floor(Math.random() * REJECTIONS.length)]!;
    const tool = TOOLS[Math.floor(Math.random() * TOOLS.length)]!;
    const agent = AGENTS[Math.floor(Math.random() * AGENTS.length)]!;
    const rec: RejectionRecord = { code: r.code, message: r.msg(tool.name), agent, toolName: tool.name, at: this.now() };
    this.rejections.unshift(rec);
    if (this.rejections.length > 120) this.rejections.pop();
    this.hub.publish({ type: "rejected", code: rec.code, message: rec.message, agent, toolName: tool.name, at: rec.at });
  }

  /** Record a rejection that came from a REAL gate decision (not the scenario). */
  recordRejection(rec: RejectionRecord): void {
    this.rejections.unshift(rec);
    if (this.rejections.length > 120) this.rejections.pop();
  }

  private hex(label: string): Hex {
    return keccak256(stringToHex(label));
  }
}
