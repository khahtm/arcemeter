/**
 * Off-chain ledger (durable, via node:sqlite). Source of truth for per-agent
 * balances checked on every call — never an RPC query (locked design §3.2).
 *
 * Money is stored as INTEGER base units (6-dec USDC) and read back as BigInt
 * (setReadBigInts) so there is zero float drift. Receipts are the audit log and
 * the input to net settlement.
 */

import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Address, Hex } from "viem";

// node:sqlite is a recent Node builtin that Vite 5 (used by Vitest) cannot resolve
// statically. Load it at runtime via createRequire so neither tsx nor Vitest tries
// to transform/resolve the import specifier.
const nodeRequire = createRequire(import.meta.url);
const { DatabaseSync } = nodeRequire("node:sqlite") as typeof import("node:sqlite");
type DatabaseSync = import("node:sqlite").DatabaseSync;

export interface Balance {
  deposited: bigint;
  spent: bigint;
  available: bigint;
}

export interface AgentBalance extends Balance {
  agent: Address;
}

export interface ReceiptRow {
  agent: Address;
  nonce: bigint;
  provider: Address;
  toolId: Hex;
  toolName: string;
  maxAmount: bigint;
  actualAmount: bigint;
  deadline: bigint;
  signature: Hex;
  resultHash: Hex;
  createdAt: number;
  settled: boolean;
  settleTx: Hex | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS balances (
  agent TEXT PRIMARY KEY,
  deposited INTEGER NOT NULL DEFAULT 0,
  spent INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS deposits (
  tx_hash TEXT NOT NULL,
  log_index INTEGER NOT NULL,
  agent TEXT NOT NULL,
  amount TEXT NOT NULL,
  block_number INTEGER NOT NULL,
  PRIMARY KEY (tx_hash, log_index)
);
CREATE TABLE IF NOT EXISTS receipts (
  agent TEXT NOT NULL,
  nonce TEXT NOT NULL,
  provider TEXT NOT NULL,
  tool_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  max_amount TEXT NOT NULL,
  actual_amount INTEGER NOT NULL,
  deadline TEXT NOT NULL,
  signature TEXT NOT NULL,
  result_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  settled INTEGER NOT NULL DEFAULT 0,
  settle_tx TEXT,
  PRIMARY KEY (agent, nonce)
);
CREATE TABLE IF NOT EXISTS cursor (id INTEGER PRIMARY KEY CHECK (id = 1), last_block INTEGER NOT NULL);
`;

export class Ledger {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(SCHEMA);
  }

  /** Credit a deposit. Idempotent on (txHash, logIndex) so replays/restarts are safe. */
  creditDeposit(
    agent: Address,
    amount: bigint,
    txHash: Hex,
    logIndex: number,
    blockNumber: bigint,
  ): boolean {
    const ins = this.db.prepare(
      "INSERT OR IGNORE INTO deposits (tx_hash, log_index, agent, amount, block_number) VALUES (?, ?, ?, ?, ?)",
    );
    const res = ins.run(txHash, logIndex, agent.toLowerCase(), amount.toString(), Number(blockNumber));
    if (res.changes === 0) return false; // already credited
    this.db
      .prepare(
        "INSERT INTO balances (agent, deposited, spent) VALUES (?, ?, 0) " +
          "ON CONFLICT(agent) DO UPDATE SET deposited = deposited + excluded.deposited",
      )
      .run(agent.toLowerCase(), amount);
    return true;
  }

  getBalance(agent: Address): Balance {
    const stmt = this.db.prepare("SELECT deposited, spent FROM balances WHERE agent = ?");
    stmt.setReadBigInts(true);
    const row = stmt.get(agent.toLowerCase()) as { deposited: bigint; spent: bigint } | undefined;
    const deposited = row?.deposited ?? 0n;
    const spent = row?.spent ?? 0n;
    return { deposited, spent, available: deposited - spent };
  }

  nonceUsed(agent: Address, nonce: bigint): boolean {
    const row = this.db
      .prepare("SELECT 1 FROM receipts WHERE agent = ? AND nonce = ?")
      .get(agent.toLowerCase(), nonce.toString());
    return row !== undefined;
  }

  /** Sum of actual charges for an agent since `sinceUnix` (for the daily cap). */
  spentSince(agent: Address, sinceUnix: number): bigint {
    const stmt = this.db.prepare(
      "SELECT COALESCE(SUM(actual_amount), 0) AS s FROM receipts WHERE agent = ? AND created_at >= ?",
    );
    stmt.setReadBigInts(true);
    const row = stmt.get(agent.toLowerCase(), sinceUnix) as { s: bigint };
    return row.s;
  }

  /** Persist a receipt and debit the agent's spendable balance, atomically. */
  recordReceipt(r: ReceiptRow): void {
    const tx = this.db;
    tx.exec("BEGIN");
    try {
      tx.prepare(
        `INSERT INTO receipts
          (agent, nonce, provider, tool_id, tool_name, max_amount, actual_amount, deadline, signature, result_hash, created_at, settled, settle_tx)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)`,
      ).run(
        r.agent.toLowerCase(),
        r.nonce.toString(),
        r.provider.toLowerCase(),
        r.toolId,
        r.toolName,
        r.maxAmount.toString(),
        r.actualAmount,
        r.deadline.toString(),
        r.signature,
        r.resultHash,
        r.createdAt,
      );
      tx.prepare(
        "INSERT INTO balances (agent, deposited, spent) VALUES (?, 0, ?) " +
          "ON CONFLICT(agent) DO UPDATE SET spent = spent + excluded.spent",
      ).run(r.agent.toLowerCase(), r.actualAmount);
      tx.exec("COMMIT");
    } catch (err) {
      tx.exec("ROLLBACK");
      throw err;
    }
  }

  /** Unsettled receipts grouped per provider (input to net settlement). */
  unsettledByProvider(): Map<Address, ReceiptRow[]> {
    const stmt = this.db.prepare("SELECT * FROM receipts WHERE settled = 0 ORDER BY created_at ASC");
    const rows = stmt.all() as Array<Record<string, unknown>>;
    const map = new Map<Address, ReceiptRow[]>();
    for (const raw of rows) {
      const r = decodeReceipt(raw);
      const list = map.get(r.provider) ?? [];
      list.push(r);
      map.set(r.provider, list);
    }
    return map;
  }

  markSettled(agent: Address, nonces: bigint[], settleTx: Hex): void {
    const upd = this.db.prepare(
      "UPDATE receipts SET settled = 1, settle_tx = ? WHERE agent = ? AND nonce = ?",
    );
    for (const n of nonces) upd.run(settleTx, agent.toLowerCase(), n.toString());
  }

  listReceipts(limit = 200): ReceiptRow[] {
    const rows = this.db
      .prepare("SELECT * FROM receipts ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map(decodeReceipt);
  }

  /** All agents with funded escrows + their spend (for the dashboard agents table). */
  listAgents(): AgentBalance[] {
    const stmt = this.db.prepare("SELECT agent, deposited, spent FROM balances ORDER BY spent DESC");
    stmt.setReadBigInts(true);
    const rows = stmt.all() as Array<{ agent: string; deposited: bigint; spent: bigint }>;
    return rows.map((r) => ({
      agent: r.agent as Address,
      deposited: r.deposited,
      spent: r.spent,
      available: r.deposited - r.spent,
    }));
  }

  getCursor(): bigint | null {
    const stmt = this.db.prepare("SELECT last_block FROM cursor WHERE id = 1");
    stmt.setReadBigInts(true);
    const row = stmt.get() as { last_block: bigint } | undefined;
    return row?.last_block ?? null;
  }

  setCursor(block: bigint): void {
    this.db
      .prepare(
        "INSERT INTO cursor (id, last_block) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET last_block = excluded.last_block",
      )
      .run(Number(block));
  }

  close(): void {
    this.db.close();
  }
}

function decodeReceipt(raw: Record<string, unknown>): ReceiptRow {
  return {
    agent: raw.agent as Address,
    nonce: BigInt(raw.nonce as string),
    provider: raw.provider as Address,
    toolId: raw.tool_id as Hex,
    toolName: raw.tool_name as string,
    maxAmount: BigInt(raw.max_amount as string),
    actualAmount: BigInt(raw.actual_amount as number | bigint),
    deadline: BigInt(raw.deadline as string),
    signature: raw.signature as Hex,
    resultHash: raw.result_hash as Hex,
    createdAt: Number(raw.created_at),
    settled: Number(raw.settled) === 1,
    settleTx: (raw.settle_tx as Hex | null) ?? null,
  };
}
