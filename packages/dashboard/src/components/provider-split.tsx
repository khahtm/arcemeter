/** Revenue split per provider — SVG donut + legend. */

import type { ProviderSlice } from "../metrics.ts";
import { short, usd6 } from "../ui-format.ts";

const COLORS = ["#22d3ee", "#8b5cf6", "#34d399", "#fbbf24", "#fb7185"];
const R = 52;
const C = 2 * Math.PI * R;

export function ProviderSplit(props: { slices: ProviderSlice[] }) {
  const { slices } = props;
  let offset = 0;
  return (
    <section className="card">
      <div className="card-head"><h3>Provider revenue</h3><span className="card-badge">{slices.length}</span></div>
      <div className="donut-wrap">
        <svg viewBox="0 0 140 140" className="donut" role="img" aria-label="provider revenue split">
          <circle cx="70" cy="70" r={R} className="donut-track" />
          {slices.map((s, i) => {
            const len = s.share * C;
            const seg = (
              <circle
                key={s.provider}
                cx="70"
                cy="70"
                r={R}
                className="donut-seg"
                stroke={COLORS[i % COLORS.length]}
                strokeDasharray={`${len} ${C - len}`}
                strokeDashoffset={-offset}
              />
            );
            offset += len;
            return seg;
          })}
          <text x="70" y="66" className="donut-center">{slices.reduce((n, s) => n + s.calls, 0)}</text>
          <text x="70" y="84" className="donut-center-sub">calls</text>
        </svg>
        <div className="donut-legend">
          {slices.map((s, i) => (
            <div className="legend-row" key={s.provider}>
              <span className="legend-dot" style={{ background: COLORS[i % COLORS.length] }} />
              <code>{short(s.provider)}</code>
              <span className="legend-val">{usd6(s.volume)}</span>
              <span className="legend-pct">{(s.share * 100).toFixed(0)}%</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
