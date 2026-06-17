/** Dashboard HTTP + SSE API mounted on the gateway's express app. */

import type { Express, Request, Response } from "express";
import { type Address, type Hex, isAddress, keccak256, stringToHex } from "viem";
import { formatUsdc } from "@arcmeter/shared";
import type { Ledger } from "./ledger.js";
import type { SettlementWorker } from "./settlement-worker.js";
import type { EventHub } from "./event-hub.js";
import type { MockScenario } from "./mock-scenario.js";

export interface DashboardConfig {
  chainId: number;
  escrowAddress: Address;
  usdcAddress: Address;
  explorerUrl: string;
  provider: Address;
}

export interface DashboardDeps {
  ledger: Ledger;
  worker: SettlementWorker;
  hub: EventHub;
  config: DashboardConfig;
  /** Mock mode: expose POST /api/mock/deposit so the agent can fund without a chain. */
  mock?: boolean;
  /** Mock scenario driver — exposes the gated-rejection log for the security panel. */
  scenario?: MockScenario;
}

export function mountDashboardApi(app: Express, deps: DashboardDeps): void {
  const { ledger, worker, hub, config, mock, scenario } = deps;

  app.get("/api/rejections", (_req: Request, res: Response) => {
    const rejections = (scenario?.recentRejections() ?? []).map((r) => ({
      code: r.code,
      message: r.message,
      agent: r.agent,
      toolName: r.toolName,
      at: r.at,
    }));
    res.json({ rejections });
  });

  // Mock-only: credit a deposit directly into the ledger (no on-chain Deposit event).
  if (mock) {
    app.post("/api/mock/deposit", (req: Request, res: Response) => {
      const { agent, amount } = (req.body ?? {}) as { agent?: string; amount?: string };
      if (!agent || !isAddress(agent)) return res.status(400).json({ error: "invalid agent address" });
      let amt: bigint;
      try {
        amt = BigInt(amount ?? "0");
      } catch {
        return res.status(400).json({ error: "invalid amount" });
      }
      if (amt <= 0n) return res.status(400).json({ error: "amount must be > 0" });
      // Unique synthetic (txHash, logIndex) so creditDeposit's idempotency allows repeat funds.
      const txHash = keccak256(stringToHex(`mock-deposit:${agent}:${amount}:${Date.now()}`)) as Hex;
      const credited = ledger.creditDeposit(agent, amt, txHash, 0, 0n);
      if (credited) {
        hub.publish({ type: "deposit", agent, amount: amt.toString(), at: Math.floor(Date.now() / 1000) });
      }
      res.json({ ok: credited, agent, amount: amt.toString(), txHash });
    });
  }

  app.get("/api/config", (_req, res) => {
    res.json({
      ...config,
      explorerTxBase: config.explorerUrl ? `${config.explorerUrl}/tx/` : "",
    });
  });

  app.get("/api/balance/:agent", (req: Request, res: Response) => {
    const agent = req.params.agent;
    if (!agent || !isAddress(agent)) return res.status(400).json({ error: "invalid agent address" });
    const b = ledger.getBalance(agent);
    res.json({
      agent,
      deposited: b.deposited.toString(),
      spent: b.spent.toString(),
      available: b.available.toString(),
      depositedDisplay: formatUsdc(b.deposited),
      spentDisplay: formatUsdc(b.spent),
      availableDisplay: formatUsdc(b.available),
    });
  });

  app.get("/api/agents", (_req: Request, res: Response) => {
    const agents = ledger.listAgents().map((a) => ({
      agent: a.agent,
      deposited: a.deposited.toString(),
      spent: a.spent.toString(),
      available: a.available.toString(),
      depositedDisplay: formatUsdc(a.deposited),
      spentDisplay: formatUsdc(a.spent),
      availableDisplay: formatUsdc(a.available),
      ratio: a.deposited > 0n ? Number(a.available) / Number(a.deposited) : 1,
    }));
    res.json({ agents });
  });

  app.get("/api/receipts", (req: Request, res: Response) => {
    const limit = Math.min(Number(req.query.limit ?? 100), 500);
    const rows = ledger.listReceipts(limit).map((r) => ({
      agent: r.agent,
      provider: r.provider,
      toolName: r.toolName,
      nonce: r.nonce.toString(),
      amount: r.actualAmount.toString(),
      amountDisplay: formatUsdc(r.actualAmount),
      settled: r.settled,
      settleTx: r.settleTx,
      at: r.createdAt,
    }));
    res.json({ receipts: rows });
  });

  // Manual "Settle on Arc" trigger (force-settles all pending receipts).
  app.post("/api/settle", async (_req: Request, res: Response) => {
    try {
      const results = await worker.settleAll(true);
      res.json({
        settlements: results.map((r) => ({
          provider: r.provider,
          txHash: r.txHash,
          count: r.count,
          total: r.total.toString(),
          totalDisplay: formatUsdc(r.total),
          explorerUrl: config.explorerUrl ? `${config.explorerUrl}/tx/${r.txHash}` : null,
        })),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Server-Sent Events: live balance/receipt/settlement stream for the dashboard.
  app.get("/api/events", (req: Request, res: Response) => {
    res.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.flushHeaders();
    res.write(`event: hello\ndata: ${JSON.stringify({ ok: true })}\n\n`);

    const unsubscribe = hub.subscribe((event) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    });
    const keepAlive = setInterval(() => res.write(": ping\n\n"), 15000);

    req.on("close", () => {
      clearInterval(keepAlive);
      unsubscribe();
    });
  });
}
