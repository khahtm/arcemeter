/**
 * Wires the ledger + payment gate + deposit listener + settlement worker + dashboard
 * into the running gateway. Returns null when escrow/settler/rpc are not configured,
 * in which case the gateway runs as a pure proxy (M2 behaviour).
 */

import type { Express } from "express";
import {
  MOCK_SETTLER_ADDRESS,
  accountFromPrivateKey,
  arcTestnet,
  loadEnv,
  makePublicClient,
  makeWalletClient,
} from "@arcmeter/shared";
import type { Address, PublicClient } from "viem";
import type { PaymentGate } from "./payment-gate.js";
import type { ToolRegistry } from "./tool-registry.js";
import { Ledger } from "./ledger.js";
import { LedgerPaymentGate, type GateEvents } from "./ledger-payment-gate.js";
import { DepositEventListener } from "./deposit-event-listener.js";
import { SettlementWorker } from "./settlement-worker.js";
import { EventHub } from "./event-hub.js";
import { mountDashboardApi } from "./dashboard-api.js";
import { seedMockLedger } from "./mock-seed.js";
import { MockScenario } from "./mock-scenario.js";

export interface GatewayRuntime {
  gate: PaymentGate;
  mountDashboardApi(app: Express): void;
}

/** Bridges gate-internal receipt/low-balance callbacks onto the dashboard SSE hub. */
function gateEvents(hub: EventHub): GateEvents {
  return {
    onReceipt: (r) =>
      hub.publish({
        type: "receipt",
        agent: r.agent,
        provider: r.provider,
        toolName: r.toolName,
        nonce: r.nonce.toString(),
        amount: r.actualAmount.toString(),
        at: r.createdAt,
      }),
    onLowBalance: (i) =>
      hub.publish({
        type: "low_balance",
        agent: i.agent,
        available: i.available.toString(),
        deposited: i.deposited.toString(),
        ratio: i.ratio,
        at: Math.floor(Date.now() / 1000),
      }),
    onReject: (i) =>
      hub.publish({
        type: "rejected",
        code: i.code,
        message: i.message,
        agent: i.agent,
        toolName: i.toolName,
        at: Math.floor(Date.now() / 1000),
      }),
  };
}

export async function tryBuildLedgerGate(registry: ToolRegistry): Promise<GatewayRuntime | null> {
  const env = loadEnv();
  if (env.mockMode) return buildMockRuntime(env);
  if (!env.escrowAddress || !env.settlerPrivateKey) {
    process.stderr.write(
      "[gateway] ESCROW_ADDRESS / SETTLER_PRIVATE_KEY not set — running as proxy (no payment)\n",
    );
    return null;
  }

  const escrowAddress = env.escrowAddress;
  const ledger = new Ledger(env.ledgerDbPath);
  const hub = new EventHub();

  const settler = accountFromPrivateKey(env.settlerPrivateKey);
  const publicClient = makePublicClient(env.rpcUrl, env.explorerUrl) as PublicClient;
  const walletClient = makeWalletClient(env.rpcUrl, settler, env.explorerUrl);
  const chain = arcTestnet(env.rpcUrl, env.explorerUrl);

  const gate = new LedgerPaymentGate({
    ledger,
    chainId: env.chainId,
    escrowAddress,
    policy: { perCallMax: env.policyPerCallMax, dailyCap: env.policyDailyCap },
    lowBalanceThreshold: env.lowBalanceThreshold,
    events: gateEvents(hub),
  });

  const listener = new DepositEventListener({
    publicClient,
    escrowAddress,
    ledger,
    pollMs: 3000,
    onCredit: (agent, amount) =>
      hub.publish({ type: "deposit", agent, amount: amount.toString(), at: Math.floor(Date.now() / 1000) }),
    onError: (err) => process.stderr.write(`[gateway] deposit listener error: ${String(err)}\n`),
  });
  await listener.start();

  const worker = new SettlementWorker({
    ledger,
    walletClient,
    publicClient,
    account: settler,
    chain,
    escrowAddress,
    minBatchUsdc: env.settleMinBatchUsdc,
    intervalSeconds: env.settleIntervalSeconds,
    onSettled: (r) =>
      hub.publish({
        type: "settled",
        provider: r.provider,
        txHash: r.txHash,
        count: r.count,
        total: r.total.toString(),
        at: Math.floor(Date.now() / 1000),
      }),
    onError: (err) => process.stderr.write(`[gateway] settlement error: ${String(err)}\n`),
  });
  worker.start();

  // Provider payout address for v1 is the settler (self-supplied tool).
  const provider = settler.address;

  return {
    gate,
    mountDashboardApi(app: Express) {
      mountDashboardApi(app, {
        ledger,
        worker,
        hub,
        config: {
          chainId: env.chainId,
          escrowAddress,
          usdcAddress: env.usdcErc20Address,
          explorerUrl: env.explorerUrl,
          provider,
        },
      });
    },
  };
}

/**
 * Mock runtime: full metered behaviour with no chain and no keys. Deposits arrive
 * via the dashboard `/api/mock/deposit` endpoint instead of on-chain Deposit events;
 * settlement produces a deterministic fake tx hash instead of a real `settle()` tx.
 * Signatures still verify for real (offline crypto), so the gate logic is exercised.
 */
function buildMockRuntime(env: ReturnType<typeof loadEnv>): GatewayRuntime {
  process.stderr.write(
    "[gateway] ARCMETER_MOCK=1 — metered mode with mock chain (no RPC, no keys, fake settle tx)\n",
  );
  const ledger = new Ledger(env.ledgerDbPath);
  const hub = new EventHub();
  const escrowAddress = env.escrowAddress as Address;
  const provider = MOCK_SETTLER_ADDRESS;

  // Populate a rich historical dataset so the dashboard opens looking like a live product.
  const seed = seedMockLedger(ledger);
  process.stderr.write(
    `[gateway] seeded mock ledger: ${seed.agents} agents, ${seed.receipts} receipts, ${seed.settledTxs} settlement txs\n`,
  );

  // Auto-play heartbeat: generates live receipts/deposits/rejections; also the rejection store.
  const scenario = new MockScenario(ledger, hub);

  const gate = new LedgerPaymentGate({
    ledger,
    chainId: env.chainId,
    escrowAddress,
    policy: { perCallMax: env.policyPerCallMax, dailyCap: env.policyDailyCap },
    lowBalanceThreshold: env.lowBalanceThreshold,
    events: {
      ...gateEvents(hub),
      // real gate rejections feed the same security panel as the scenario's
      onReject: (i) => {
        scenario.recordRejection({ code: i.code, message: i.message, agent: i.agent, toolName: i.toolName, at: Math.floor(Date.now() / 1000) });
        hub.publish({ type: "rejected", code: i.code, message: i.message, agent: i.agent, toolName: i.toolName, at: Math.floor(Date.now() / 1000) });
      },
    },
  });

  // Periodic auto-settle that still leaves a visible pending backlog between runs,
  // so both the live "settled" stream and the manual "Settle on Arc" button have data.
  const worker = new SettlementWorker({
    ledger,
    mockTx: true,
    escrowAddress,
    minBatchUsdc: 80_000n,
    intervalSeconds: 30,
    onSettled: (r) =>
      hub.publish({
        type: "settled",
        provider: r.provider,
        txHash: r.txHash,
        count: r.count,
        total: r.total.toString(),
        at: Math.floor(Date.now() / 1000),
      }),
    onError: (err) => process.stderr.write(`[gateway] settlement error: ${String(err)}\n`),
  });
  worker.start();
  scenario.start();

  return {
    gate,
    mountDashboardApi(app: Express) {
      mountDashboardApi(app, {
        ledger,
        worker,
        hub,
        mock: true,
        scenario,
        config: {
          chainId: env.chainId,
          escrowAddress,
          usdcAddress: env.usdcErc20Address,
          explorerUrl: env.explorerUrl,
          provider,
        },
      });
    },
  };
}
