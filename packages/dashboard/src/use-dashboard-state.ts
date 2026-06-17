/** Dashboard data layer: auto-selects a live gateway or the in-browser mock engine,
 * then merges its event stream and exposes a manual settle trigger. */

import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import {
  type AgentView,
  type ArcMeterEvent,
  type DataSource,
  type GatewayConfig,
  type ReceiptView,
  type RejectionView,
  detectGateway,
  formatUsdc,
  remoteSource,
} from "./gateway-api.ts";
import { MockEngine } from "./mock-engine.ts";

const MAX_RECEIPTS = 500;
const MAX_REJECTIONS = 80;

export interface DashboardState {
  config: GatewayConfig | null;
  receipts: ReceiptView[];
  agents: AgentView[];
  rejections: RejectionView[];
  liveAgent: string | null;
  connected: boolean;
  standalone: boolean;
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
  const [standalone, setStandalone] = useState(false);
  const [settling, setSettling] = useState(false);
  const [lowBalance, setLowBalance] = useState(false);
  const [lastSettleTx, setLastSettleTx] = useState<string | null>(null);
  const source = useRef<DataSource | null>(null);

  useEffect(() => {
    let unsub: (() => void) | undefined;
    let cancelled = false;

    void (async () => {
      const hasGateway = await detectGateway();
      if (cancelled) return;
      const src: DataSource = hasGateway ? remoteSource : new MockEngine();
      source.current = src;
      setStandalone(!hasGateway);

      void src.config().then((c) => !cancelled && setConfig(c));
      void src.getReceipts().then((r) => !cancelled && setReceipts(r));
      void src.getAgents().then((a) => !cancelled && setAgents(a));
      void src.getRejections().then((r) => !cancelled && setRejections(r));

      unsub = src.subscribe((e) => {
        setConnected(true);
        handleEvent(e, { setLiveAgent, setAgents, setReceipts, setRejections, setLowBalance, refreshAgents: () => void src.getAgents().then(setAgents) });
      });
    })();

    return () => {
      cancelled = true;
      unsub?.();
    };
  }, []);

  const onSettle = useCallback(async () => {
    if (!source.current) return;
    setSettling(true);
    try {
      const res = await source.current.settle();
      if (res) setLastSettleTx(res.txHash);
      void source.current.getAgents().then(setAgents);
    } catch (err) {
      alert(`Settle failed: ${err instanceof Error ? err.message : err}`);
    } finally {
      setSettling(false);
    }
  }, []);

  return { config, receipts, agents, rejections, liveAgent, connected, standalone, settling, lowBalance, lastSettleTx, onSettle };
}

interface Setters {
  setLiveAgent: (a: string) => void;
  setAgents: Dispatch<SetStateAction<AgentView[]>>;
  setReceipts: Dispatch<SetStateAction<ReceiptView[]>>;
  setRejections: Dispatch<SetStateAction<RejectionView[]>>;
  setLowBalance: (v: boolean) => void;
  refreshAgents: () => void;
}

function handleEvent(e: ArcMeterEvent, s: Setters): void {
  if (e.type === "deposit") {
    s.setLiveAgent(e.agent);
    s.setAgents((list) => mergeAgent(list, e.agent, BigInt(e.amount), 0n));
  } else if (e.type === "receipt") {
    s.setLiveAgent(e.agent);
    s.setAgents((list) => mergeAgent(list, e.agent, 0n, BigInt(e.amount)));
    s.setReceipts((rs) =>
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
    s.setLowBalance(true);
  } else if (e.type === "settled") {
    s.setReceipts((rs) => rs.map((r) => (r.settled ? r : { ...r, settled: true, settleTx: e.txHash })));
    s.setLowBalance(false);
    s.refreshAgents();
  } else if (e.type === "rejected") {
    s.setRejections((rj) =>
      [{ code: e.code, message: e.message, agent: e.agent, toolName: e.toolName, at: e.at }, ...rj].slice(0, MAX_REJECTIONS),
    );
  }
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
