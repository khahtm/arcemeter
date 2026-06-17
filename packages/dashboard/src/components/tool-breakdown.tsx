/** Per-tool revenue + call breakdown with share bars. */

import type { ToolStat } from "../metrics.ts";
import { compact } from "../metrics.ts";
import { usd6 } from "../ui-format.ts";
import type { Selection } from "./detail-drawer.tsx";

export function ToolBreakdown(props: { stats: ToolStat[]; onSelect: (s: Selection) => void }) {
  const { stats, onSelect } = props;
  return (
    <section className="card">
      <div className="card-head"><h3>Tool revenue</h3><span className="card-badge">{stats.length}</span></div>
      <div className="tool-list">
        {stats.length === 0 && <div className="empty">No calls yet.</div>}
        {stats.map((t) => (
          <div className="tool-row clickable" key={t.tool} onClick={() => onSelect({ kind: "tool", id: t.tool, label: t.tool })}>
            <div className="tool-meta">
              <span className="tool-name">{t.tool}</span>
              <span className="tool-calls">{compact(t.calls)} calls</span>
            </div>
            <div className="tool-bar-wrap">
              <div className="tool-bar" style={{ width: `${Math.max(2, t.share * 100)}%` }} />
            </div>
            <span className="tool-vol">{usd6(t.volume)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
