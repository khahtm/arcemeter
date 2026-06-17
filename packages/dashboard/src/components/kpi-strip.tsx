/** Headline KPI cards — the fintech-terminal top numbers. */

import type { Kpis } from "../metrics.ts";
import { compact } from "../metrics.ts";
import { usd6 } from "../ui-format.ts";

export function KpiStrip(props: { kpis: Kpis; txsSaved: number }) {
  const k = props.kpis;
  const cards: { label: string; value: string; sub?: string; accent?: string }[] = [
    { label: "Metered volume", value: usd6(k.volume), sub: `${compact(k.totalCalls)} calls`, accent: "cyan" },
    { label: "Settled on Arc", value: usd6(k.settledVolume), sub: `${compact(k.settledCount)} calls`, accent: "green" },
    { label: "Pending settle", value: usd6(k.pendingVolume), sub: `${compact(k.pendingCount)} calls`, accent: "amber" },
    { label: "Avg / call", value: usd6(k.avgPerCall), sub: `${k.callsPerMin.toFixed(1)} calls/min`, accent: "violet" },
    { label: "On-chain txs saved", value: compact(props.txsSaved), sub: "vs 1 tx/call", accent: "green" },
    { label: "Agents · tools", value: `${compact(k.agents)} · ${compact(k.tools)}`, sub: `${k.providers} providers`, accent: "cyan" },
  ];
  return (
    <section className="kpi-strip">
      {cards.map((c) => (
        <div className={`kpi ${c.accent ?? ""}`} key={c.label}>
          <div className="kpi-label">{c.label}</div>
          <div className="kpi-value">{c.value}</div>
          {c.sub && <div className="kpi-sub">{c.sub}</div>}
        </div>
      ))}
    </section>
  );
}
