/** ArcMeter live metering terminal — composes the dashboard from focused panels. */

import { useMemo, useState } from "react";
import { useDashboardState } from "./use-dashboard-state.ts";
import {
  computeKpis,
  deriveSettlements,
  gasSaved,
  providerSplit,
  spendSeries,
  toolBreakdown,
} from "./metrics.ts";
import { StatusBar } from "./components/status-bar.tsx";
import { KpiStrip } from "./components/kpi-strip.tsx";
import { SpendChart } from "./components/spend-chart.tsx";
import { SettlePanel } from "./components/settle-panel.tsx";
import { ToolBreakdown } from "./components/tool-breakdown.tsx";
import { AgentsPanel } from "./components/agents-panel.tsx";
import { ProviderSplit } from "./components/provider-split.tsx";
import { SecurityPanel } from "./components/security-panel.tsx";
import { SettlementsPanel } from "./components/settlements-panel.tsx";
import { ReceiptsFeed } from "./components/receipts-feed.tsx";
import { DetailDrawer, type Selection } from "./components/detail-drawer.tsx";

export function Dashboard() {
  const s = useDashboardState();
  const [selection, setSelection] = useState<Selection | null>(null);

  const kpis = useMemo(() => computeKpis(s.receipts), [s.receipts]);
  const tools = useMemo(() => toolBreakdown(s.receipts), [s.receipts]);
  const series = useMemo(() => spendSeries(s.receipts), [s.receipts]);
  const settlements = useMemo(() => deriveSettlements(s.receipts), [s.receipts]);
  const providers = useMemo(() => providerSplit(s.receipts), [s.receipts]);
  const saved = useMemo(() => gasSaved(s.receipts, settlements.length), [s.receipts, settlements.length]);

  return (
    <div className="app">
      <StatusBar config={s.config} connected={s.connected} liveAgent={s.liveAgent} />
      <KpiStrip kpis={kpis} txsSaved={saved.saved} />

      <div className="grid grid-main">
        <SpendChart series={series} />
        <SettlePanel
          pendingVolume={kpis.pendingVolume}
          pendingCount={kpis.pendingCount}
          settling={s.settling}
          lowBalance={s.lowBalance}
          lastSettleTx={s.lastSettleTx}
          config={s.config}
          onSettle={s.onSettle}
        />
      </div>

      <div className="grid grid-3">
        <ToolBreakdown stats={tools} onSelect={setSelection} />
        <ProviderSplit slices={providers} />
        <AgentsPanel agents={s.agents} liveAgent={s.liveAgent} onSelect={setSelection} />
      </div>

      <div className="grid grid-2">
        <SecurityPanel rejections={s.rejections} totalCalls={kpis.totalCalls} />
        <ReceiptsFeed receipts={s.receipts} />
      </div>

      <SettlementsPanel settlements={settlements} config={s.config} onSelect={setSelection} />

      <footer className="foot">
        ArcMeter · metered at the MCP layer · settled on Arc · <span className="foot-mock">mock data</span> · click a tool / agent / settlement to drill in
      </footer>

      <DetailDrawer selection={selection} receipts={s.receipts} onClose={() => setSelection(null)} />
    </div>
  );
}
