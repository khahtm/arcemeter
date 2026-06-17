/** Gating / security panel — calls blocked BEFORE execution, with reject rate. */

import type { RejectionView } from "../gateway-api.ts";
import { short, relTime } from "../ui-format.ts";

const CODE_LABEL: Record<string, string> = {
  INSUFFICIENT_BALANCE: "balance",
  POLICY_PER_CALL_EXCEEDED: "per-call cap",
  POLICY_DAILY_CAP_EXCEEDED: "daily cap",
  NONCE_REUSED: "replay",
  EXPIRED: "expired",
  INVALID_SIGNATURE: "bad sig",
  AUTH_MISMATCH: "mismatch",
};

export function SecurityPanel(props: { rejections: RejectionView[]; totalCalls: number }) {
  const { rejections, totalCalls } = props;
  const denom = totalCalls + rejections.length;
  const rate = denom > 0 ? (rejections.length / denom) * 100 : 0;
  return (
    <section className="card sec-card">
      <div className="card-head">
        <h3>Gate · blocked pre-execution</h3>
        <span className="card-badge">{rate.toFixed(1)}% rejected</span>
      </div>
      <div className="sec-list">
        {rejections.length === 0 && <div className="empty">No calls blocked yet.</div>}
        {rejections.slice(0, 40).map((r, i) => (
          <div className="sec-row" key={`${r.agent}-${r.at}-${i}`}>
            <span className="sec-code">{CODE_LABEL[r.code] ?? r.code}</span>
            <span className="sec-msg">{r.message}</span>
            <span className="sec-agent">{short(r.agent)}</span>
            <span className="sec-age">{relTime(r.at)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
