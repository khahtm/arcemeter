/** Live receipt tape — newest metered calls streaming in via SSE. */

import type { ReceiptView } from "../gateway-api.ts";
import { short, usd6, relTime } from "../ui-format.ts";

export function ReceiptsFeed(props: { receipts: ReceiptView[] }) {
  const rows = props.receipts.slice(0, 60);
  return (
    <section className="card feed-card">
      <div className="card-head"><h3>Live receipts</h3><span className="card-badge">{props.receipts.length}</span></div>
      <div className="feed">
        {rows.length === 0 && <div className="empty">No calls yet. Run the agent.</div>}
        {rows.map((r) => (
          <div className={`feed-row ${r.settled ? "settled" : "pending"}`} key={`${r.agent}-${r.nonce}`}>
            <span className="feed-state" />
            <span className="feed-tool">{r.toolName}</span>
            <span className="feed-agent">{short(r.agent)}</span>
            <span className="feed-amt">{usd6(r.amount)}</span>
            <span className="feed-age">{relTime(r.at)}</span>
            <span className={`feed-tag ${r.settled ? "ok" : ""}`}>{r.settled ? "settled" : "pending"}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
