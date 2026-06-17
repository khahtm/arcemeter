/**
 * Settlement worker. Batches unsettled receipts per provider and submits ONE net
 * `Escrow.settle()` tx that pays the provider and debits each agent on-chain.
 *
 * Pre-filters already-settled nonces (ledger returns settled=0 only) and drops
 * receipts whose deadline has passed — an expired item would revert the whole
 * atomic batch on-chain. settle() itself keeps revert-on-replay as the safety net.
 */

import { ESCROW_ABI } from "@arcmeter/shared";
import { keccak256, stringToHex } from "viem";
import type { Account, Address, Chain, Hex, PublicClient, WalletClient } from "viem";
import type { Ledger, ReceiptRow } from "./ledger.js";

export interface SettlementItem {
  agent: Address;
  provider: Address;
  amount: bigint;
  maxAmount: bigint;
  nonce: bigint;
  deadline: bigint;
  toolId: Hex;
  agentSignature: Hex;
}

export interface SettlementResult {
  provider: Address;
  txHash: Hex;
  count: number;
  total: bigint;
}

export interface SettlementWorkerOptions {
  ledger: Ledger;
  /** Chain clients are required for real settlement; omitted (with mockTx) in mock mode. */
  walletClient?: WalletClient;
  publicClient?: PublicClient;
  account?: Account;
  chain?: Chain;
  escrowAddress: Address;
  minBatchUsdc: bigint;
  intervalSeconds: number;
  /** Skip the on-chain settle() tx; mark receipts settled with a deterministic fake hash. */
  mockTx?: boolean;
  now?: () => number;
  onSettled?: (r: SettlementResult) => void;
  onError?: (err: unknown) => void;
}

export class SettlementWorker {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(private readonly opts: SettlementWorkerOptions) {}

  start(): void {
    this.timer = setInterval(() => {
      void this.tick();
    }, this.opts.intervalSeconds * 1000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private now(): number {
    return this.opts.now ? this.opts.now() : Math.floor(Date.now() / 1000);
  }

  /** Interval-driven: settle providers whose accrued amount meets the threshold. */
  private async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.settleAll(false);
    } catch (err) {
      this.opts.onError?.(err);
    } finally {
      this.busy = false;
    }
  }

  /**
   * Settle every provider. With force=false only batches >= minBatchUsdc settle;
   * force=true (manual "Settle on Arc" trigger) settles all pending.
   */
  async settleAll(force: boolean): Promise<SettlementResult[]> {
    const byProvider = this.opts.ledger.unsettledByProvider();
    const results: SettlementResult[] = [];
    for (const [provider, receipts] of byProvider) {
      const result = await this.settleProvider(provider, receipts, force);
      if (result) results.push(result);
    }
    return results;
  }

  private async settleProvider(
    provider: Address,
    receipts: ReceiptRow[],
    force: boolean,
  ): Promise<SettlementResult | null> {
    const now = BigInt(this.now());
    const live = receipts.filter((r) => r.deadline > now && r.actualAmount > 0n);
    if (live.length === 0) return null;

    const total = live.reduce((sum, r) => sum + r.actualAmount, 0n);
    if (!force && total < this.opts.minBatchUsdc) return null;

    const batch: SettlementItem[] = live.map((r) => ({
      agent: r.agent,
      provider: r.provider,
      amount: r.actualAmount,
      maxAmount: r.maxAmount,
      nonce: r.nonce,
      deadline: r.deadline,
      toolId: r.toolId,
      agentSignature: r.signature,
    }));

    const { walletClient, publicClient, account, chain, escrowAddress, ledger, mockTx } = this.opts;
    let txHash: Hex;
    if (mockTx) {
      // Mock settlement: no chain write. Derive a unique, real-looking 32-byte hash
      // from the batch so the dashboard/receipts get a stable explorer-style id.
      const seed = batch.map((b) => `${b.agent}:${b.nonce}:${b.amount}`).join("|");
      txHash = keccak256(stringToHex(`mock-settle:${provider}:${seed}`));
    } else {
      txHash = await walletClient!.writeContract({
        address: escrowAddress,
        abi: ESCROW_ABI,
        functionName: "settle",
        args: [batch],
        account: account!,
        chain,
      });
      await publicClient!.waitForTransactionReceipt({ hash: txHash });
    }

    // group nonces by agent for marking
    const byAgent = new Map<Address, bigint[]>();
    for (const r of live) {
      const list = byAgent.get(r.agent) ?? [];
      list.push(r.nonce);
      byAgent.set(r.agent, list);
    }
    for (const [agent, nonces] of byAgent) ledger.markSettled(agent, nonces, txHash);

    const result: SettlementResult = { provider, txHash, count: live.length, total };
    this.opts.onSettled?.(result);
    return result;
  }
}
