/** Hand-rolled SVG: cumulative spend area + per-bucket volume bars (no chart deps). */

import type { TimeBucket } from "../metrics.ts";
import { usd6 } from "../ui-format.ts";

const W = 820;
const H = 240;
const PAD = { l: 8, r: 8, t: 16, b: 8 };

export function SpendChart(props: { series: TimeBucket[] }) {
  const s = props.series;
  if (s.length < 2) {
    return (
      <section className="card chart-card">
        <div className="card-head"><h3>Cumulative spend</h3></div>
        <div className="empty">Awaiting metered calls…</div>
      </section>
    );
  }

  const innerW = W - PAD.l - PAD.r;
  const innerH = H - PAD.t - PAD.b;
  const maxCum = Math.max(...s.map((b) => b.cum), 1);
  const maxVol = Math.max(...s.map((b) => b.vol), 1);
  const x = (i: number) => PAD.l + (i / (s.length - 1)) * innerW;
  const yCum = (v: number) => PAD.t + innerH - (v / maxCum) * innerH;

  const linePts = s.map((b, i) => `${x(i).toFixed(1)},${yCum(b.cum).toFixed(1)}`).join(" ");
  const areaPts = `${PAD.l},${PAD.t + innerH} ${linePts} ${PAD.l + innerW},${PAD.t + innerH}`;
  const barW = Math.max(1.5, (innerW / s.length) * 0.6);

  return (
    <section className="card chart-card">
      <div className="card-head">
        <h3>Cumulative spend</h3>
        <span className="card-badge">{usd6(BigInt(Math.round(s[s.length - 1]!.cum)))}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="chart-svg" role="img" aria-label="cumulative spend over time">
        <defs>
          <linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((g) => (
          <line key={g} x1={PAD.l} x2={PAD.l + innerW} y1={PAD.t + innerH * g} y2={PAD.t + innerH * g} className="grid" />
        ))}
        {s.map((b, i) => {
          const h = (b.vol / maxVol) * innerH * 0.5;
          return <rect key={i} x={x(i) - barW / 2} y={PAD.t + innerH - h} width={barW} height={h} className="vol-bar" />;
        })}
        <polygon points={areaPts} fill="url(#area)" />
        <polyline points={linePts} className="cum-line" />
      </svg>
    </section>
  );
}
