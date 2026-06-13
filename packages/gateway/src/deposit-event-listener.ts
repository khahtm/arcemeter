/**
 * Seeds the ledger by listening to on-chain Escrow `Deposit` events. Polls
 * getContractEvents from a persisted cursor so restarts don't miss or double-count
 * (creditDeposit is idempotent on tx hash + log index).
 */

import { ESCROW_ABI } from "@arcmeter/shared";
import type { Address, PublicClient } from "viem";
import type { Ledger } from "./ledger.js";

export interface DepositListenerOptions {
  publicClient: PublicClient;
  escrowAddress: Address;
  ledger: Ledger;
  /** Block to start from on a fresh ledger (no cursor yet). Default 0. */
  fromBlock?: bigint;
  pollMs?: number;
  onCredit?: (agent: Address, amount: bigint) => void;
  onError?: (err: unknown) => void;
}

export class DepositEventListener {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly opts: DepositListenerOptions) {}

  async start(): Promise<void> {
    await this.syncOnce();
    this.timer = setInterval(() => {
      void this.syncOnce();
    }, this.opts.pollMs ?? 3000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Catch the ledger up to the latest block. Safe to call repeatedly. */
  async syncOnce(): Promise<void> {
    if (this.running) return; // avoid overlapping polls
    this.running = true;
    try {
      const { publicClient, escrowAddress, ledger } = this.opts;
      // Always read fresh — viem caches getBlockNumber (~pollingInterval) by default,
      // which would make an event poller miss freshly mined blocks.
      const latest = await publicClient.getBlockNumber({ cacheTime: 0 });
      const cursor = ledger.getCursor();
      const fromBlock = cursor !== null ? cursor + 1n : (this.opts.fromBlock ?? 0n);
      if (fromBlock > latest) return;

      const logs = await publicClient.getContractEvents({
        address: escrowAddress,
        abi: ESCROW_ABI,
        eventName: "Deposit",
        fromBlock,
        toBlock: latest,
      });

      for (const log of logs) {
        const args = log.args as { agent?: Address; amount?: bigint };
        if (!args.agent || args.amount === undefined) continue;
        const credited = ledger.creditDeposit(
          args.agent,
          args.amount,
          log.transactionHash!,
          log.logIndex!,
          log.blockNumber!,
        );
        if (credited) this.opts.onCredit?.(args.agent, args.amount);
      }
      ledger.setCursor(latest);
    } catch (err) {
      this.opts.onError?.(err);
    } finally {
      this.running = false;
    }
  }
}
