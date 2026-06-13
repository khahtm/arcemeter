import { useCallback, useEffect, useRef, useState } from "react";
import {
  type ArcMeterEvent,
  type GatewayConfig,
  type ReceiptView,
  type SettlementView,
  fetchBalance,
  fetchConfig,
  fetchReceipts,
  formatUsdc,
  subscribeEvents,
  triggerSettle,
} from "./gateway-api.ts";

export function Dashboard() {
  const [config, setConfig] = useState<GatewayConfig | null>(null);
  const [agent, setAgent] = useState<string | null>(null);
  const [deposited, setDeposited] = useState(0n);
  const [spent, setSpent] = useState(0n);
  const [receipts, setReceipts] = useState<ReceiptView[]>([]);
  const [settlements, setSettlements] = useState<SettlementView[]>([]);
  const [settling, setSettling] = useState(false);
  const [lowBalance, setLowBalance] = useState(false);
  const flash = useRef<HTMLDivElement>(null);

  // initial load
  useEffect(() => {
    void fetchConfig().then(setConfig);
    void fetchReceipts().then((rs) => {
      setReceipts(rs);
      const a = rs[0]?.agent;
      if (a) {
        setAgent(a);
        void refreshBalance(a);
      }
    });
  }, []);

  const refreshBalance = useCallback(async (a: string) => {
    const b = await fetchBalance(a);
    setDeposited(BigInt(b.deposited));
    setSpent(BigInt(b.spent));
  }, []);

  // live events
  useEffect(() => {
    return subscribeEvents((e: ArcMeterEvent) => {
      if (e.type === "deposit") {
        setAgent(e.agent);
        setDeposited((d) => d + BigInt(e.amount));
      } else if (e.type === "receipt") {
        setAgent(e.agent);
        setSpent((s) => s + BigInt(e.amount));
        setReceipts((rs) => [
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
        ].slice(0, 200));
        pulse();
      } else if (e.type === "low_balance") {
        setLowBalance(true);
      } else if (e.type === "settled") {
        setReceipts((rs) => rs.map((r) => (r.settled ? r : { ...r, settled: true, settleTx: e.txHash })));
      }
    });
  }, []);

  function pulse() {
    const el = flash.current;
    if (!el) return;
    el.classList.remove("pulse");
    void el.offsetWidth;
    el.classList.add("pulse");
  }

  async function onSettle() {
    setSettling(true);
    try {
      const results = await triggerSettle();
      setSettlements((s) => [...results, ...s]);
    } catch (err) {
      alert(`Settle failed: ${err instanceof Error ? err.message : err}`);
    } finally {
      setSettling(false);
    }
  }

  const available = deposited - spent;
  const accrued = receipts.filter((r) => !r.settled).reduce((sum, r) => sum + BigInt(r.amount), 0n);
  const ratio = deposited > 0n ? Number(available) / Number(deposited) : 1;

  return (
    <div className="app">
      <header>
        <div className="brand">
          <span className="logo">◢◣</span> ArcMeter
          <span className="tag">agent metering · settled on Arc</span>
        </div>
        <div className="chain">
          {config ? `chain ${config.chainId}` : "connecting…"}
          {config && <code className="addr">escrow {short(config.escrowAddress)}</code>}
        </div>
      </header>

      <section className="split">
        <Panel
          kind="agent"
          title="Agent escrow"
          sub={agent ? short(agent) : "waiting for deposit…"}
          big={formatUsdc(available)}
          rows={[
            ["Deposited", formatUsdc(deposited)],
            ["Spent", formatUsdc(spent)],
          ]}
          bar={ratio}
          warn={lowBalance}
        />
        <Panel
          kind="provider"
          title="Provider balance"
          sub={config ? short(config.provider) : ""}
          big={formatUsdc(accrued)}
          rows={[
            ["Accrued (unsettled)", formatUsdc(accrued)],
            ["Calls", String(receipts.filter((r) => !r.settled).length)],
          ]}
          bar={deposited > 0n ? Number(accrued) / Number(deposited) : 0}
        />
      </section>

      <div className="settle-bar">
        <button className="settle" onClick={onSettle} disabled={settling || accrued === 0n}>
          {settling ? "Settling on Arc…" : `⚡ Settle on Arc (${formatUsdc(accrued)})`}
        </button>
        {lowBalance && <span className="low">⚠ low balance — agent should top up</span>}
      </div>

      {settlements.length > 0 && (
        <section className="settlements">
          <h3>Settlements</h3>
          {settlements.map((s) => (
            <div className="settle-row" key={s.txHash}>
              <span>net {s.totalDisplay} → {short(s.provider)} · {s.count} calls</span>
              {s.explorerUrl ? (
                <a href={s.explorerUrl} target="_blank" rel="noreferrer">{short(s.txHash)} ↗</a>
              ) : (
                <code>{short(s.txHash)}</code>
              )}
            </div>
          ))}
        </section>
      )}

      <section className="receipts" ref={flash}>
        <h3>Live receipts <span className="count">{receipts.length}</span></h3>
        <div className="log">
          {receipts.length === 0 && <div className="empty">No calls yet. Run the agent.</div>}
          {receipts.map((r) => (
            <div className={`receipt ${r.settled ? "done" : ""}`} key={`${r.agent}-${r.nonce}`}>
              <span className="tool">{r.toolName}</span>
              <span className="amt">{r.amountDisplay}</span>
              <span className="nonce">#{r.nonce.slice(0, 8)}</span>
              <span className="state">{r.settled ? "settled" : "pending"}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function Panel(props: {
  kind: "agent" | "provider";
  title: string;
  sub: string;
  big: string;
  rows: [string, string][];
  bar: number;
  warn?: boolean;
}) {
  return (
    <div className={`panel ${props.kind} ${props.warn ? "warn" : ""}`}>
      <div className="panel-title">{props.title}</div>
      <div className="panel-sub">{props.sub}</div>
      <div className="panel-big">{props.big}</div>
      <div className="meter"><div className="fill" style={{ width: `${Math.max(0, Math.min(1, props.bar)) * 100}%` }} /></div>
      {props.rows.map(([k, v]) => (
        <div className="panel-row" key={k}><span>{k}</span><span>{v}</span></div>
      ))}
    </div>
  );
}

function short(s: string): string {
  return s.length > 12 ? `${s.slice(0, 6)}…${s.slice(-4)}` : s;
}
