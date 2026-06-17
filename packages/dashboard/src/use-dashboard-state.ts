/** Dashboard data layer: initial load + live SSE merge + manual settle trigger. */

import { type Dispatch, type SetStateAction, useCallback, useEffect, useState } from "react";
import {
  type AgentView,
  type ArcMeterEvent,
  type GatewayConfig,
  type ReceiptView,
  type RejectionView,
  fetchAgents,
  fetchConfig,
  fetchReceipts,
  fetchRejections,
  formatUsdc,
  subscribeEvents,
  triggerSettle,
} from "./gateway-api.ts";

const MAX_RECEIPTS = 500;
const MAX_REJECTIONS = 80;

export interface DashboardState {
  config: GatewayConfig | null;
  receipts: ReceiptView[];
  agents: AgentView[];
  rejections: RejectionView[];
  liveAgent: string | null;
  connected: boolean;
  settling: boolean;
  lowBalance: boolean;
  lastSettleTx: string | null;
  onSettle: () => Promise<void>;
}

export function useDashboardState(): DashboardState {
  const [config, setConfig] = useState<GatewayConfig | null>(null);
  const [receipts, setReceipts] = useState<ReceiptView[]>([]);
  const [agents, setAgents] = useState<AgentView[]>([]);
  const [rejections, setRejections] = useState<RejectionView[]>([]);
  const [liveAgent, setLiveAgent] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [settling, setSettling] = useState(false);
  const [lowBalance, setLowBalance] = useState(false);
  const [lastSettleTx, setLastSettleTx] = useState<string | null>(null);

  useEffect(() => {
    void fetchConfig().then(setConfig);
    void fetchReceipts().then(setReceipts);
    void fetchAgents().then(setAgents);
    void fetchRejections().then(setRejections);
  }, []);

  useEffect(() => {
    return subscribeEvents((e: ArcMeterEvent) => {
      setConnected(true);
      if (e.type === "deposit") {
        setLiveAgent(e.agent);
        upsertAgentDeposit(setAgents, e.agent, e.amount);
      } else if (e.type === "receipt") {
        setLiveAgent(e.agent);
        upsertAgentSpend(setAgents, e.agent, e.amount);
        setReceipts((rs) =>
          [
            {
              agent: e.agent,
              provider: e.provider,
              toolName: e.toolName,
              nonce: e.nonce,
              amount: e.amount,
              amountDisplay: formatUsdc(e.amount),
              settled: false,
              settleTx: null,
              at: e.at,
            },
            ...rs,
          ].slice(0, MAX_RECEIPTS),
        );
      } else if (e.type === "low_balance") {
        setLowBalance(true);
      } else if (e.type === "settled") {
        setReceipts((rs) => rs.map((r) => (r.settled ? r : { ...r, settled: true, settleTx: e.txHash })));
        setLowBalance(false);
        void fetchAgents().then(setAgents);
      } else if (e.type === "rejected") {
        setRejections((rj) =>
          [{ code: e.code, message: e.message, agent: e.agent, toolName: e.toolName, at: e.at }, ...rj].slice(0, MAX_REJECTIONS),
        );
      }
    });
  }, []);

  const onSettle = useCallback(async () => {
    setSettling(true);
    try {
      const results = await triggerSettle();
      if (results[0]) setLastSettleTx(results[0].txHash);
      // settled receipts also arrive via SSE; refresh agents to reflect payouts.
      void fetchAgents().then(setAgents);
    } catch (err) {
      alert(`Settle failed: ${err instanceof Error ? err.message : err}`);
    } finally {
      setSettling(false);
    }
  }, []);

  return { config, receipts, agents, rejections, liveAgent, connected, settling, lowBalance, lastSettleTx, onSettle };
}

function upsertAgentSpend(set: Dispatch<SetStateAction<AgentView[]>>, agent: string, amount: string): void {
  set((list) => mergeAgent(list, agent, 0n, BigInt(amount)));
}
function upsertAgentDeposit(set: Dispatch<SetStateAction<AgentView[]>>, agent: string, amount: string): void {
  set((list) => mergeAgent(list, agent, BigInt(amount), 0n));
}

/** Apply a deposit/spend delta to an agent row (creating it if new), recompute display. */
function mergeAgent(list: AgentView[], agent: string, dDeposit: bigint, dSpend: bigint): AgentView[] {
  const key = agent.toLowerCase();
  const idx = list.findIndex((a) => a.agent.toLowerCase() === key);
  const prev =
    idx >= 0 ? list[idx]! : { agent, deposited: "0", spent: "0", available: "0", depositedDisplay: "", spentDisplay: "", availableDisplay: "", ratio: 1 };
  const deposited = BigInt(prev.deposited) + dDeposit;
  const spent = BigInt(prev.spent) + dSpend;
  const available = deposited - spent;
  const row: AgentView = {
    agent: prev.agent,
    deposited: deposited.toString(),
    spent: spent.toString(),
    available: available.toString(),
    depositedDisplay: formatUsdc(deposited),
    spentDisplay: formatUsdc(spent),
    availableDisplay: formatUsdc(available),
    ratio: deposited > 0n ? Number(available) / Number(deposited) : 1,
  };
  const next = idx >= 0 ? list.map((a, i) => (i === idx ? row : a)) : [...list, row];
  return next.sort((a, b) => Number(BigInt(b.spent) - BigInt(a.spent)));
}
