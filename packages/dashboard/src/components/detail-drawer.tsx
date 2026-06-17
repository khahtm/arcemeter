/** Drill-down drawer: filtered receipts + stats for a clicked tool / agent / settlement. */

import type { ReceiptView } from "../gateway-api.ts";
import { short, usd6, relTime } from "../ui-format.ts";

export interface Selection {
  kind: "tool" | "agent" | "settlement";
  id: string;
  label: string;
}

const KIND_TITLE: Record<Selection["kind"], string> = { tool: "Tool", agent: "Agent", settlement: "Settlement tx" };

function matches(r: ReceiptView, sel: Selection): boolean {
  if (sel.kind === "tool") return r.toolName === sel.id;
  if (sel.kind === "agent") return r.agent.toLowerCase() === sel.id.toLowerCase();
  return r.settleTx === sel.id;
}

export function DetailDrawer(props: { selection: Selection | null; receipts: ReceiptView[]; onClose: () => void }) {
  const { selection, receipts, onClose } = props;
  if (!selection) return null;

  const rows = receipts.filter((r) => matches(r, selection));
  const volume = rows.reduce((n, r) => n + BigInt(r.amount), 0n);
  const settled = rows.filter((r) => r.settled).length;

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <div>
            <div className="drawer-kind">{KIND_TITLE[selection.kind]}</div>
            <div className="drawer-title">{selection.label}</div>
          </div>
          <button className="drawer-close" onClick={onClose} aria-label="close">✕</button>
        </div>
        <div className="drawer-stats">
          <div><span className="ds-k">Calls</span><span className="ds-v">{rows.length}</span></div>
          <div><span className="ds-k">Volume</span><span className="ds-v">{usd6(volume)}</span></div>
          <div><span className="ds-k">Settled</span><span className="ds-v">{settled}/{rows.length}</span></div>
        </div>
        <div className="drawer-feed">
          {rows.length === 0 && <div className="empty">No matching receipts loaded.</div>}
          {rows.slice(0, 120).map((r) => (
            <div className={`feed-row ${r.settled ? "settled" : "pending"}`} key={`${r.agent}-${r.nonce}`}>
              <span className="feed-state" />
              <span className="feed-tool">{selection.kind === "tool" ? short(r.agent) : r.toolName}</span>
              <span className="feed-amt">{usd6(r.amount)}</span>
              <span className="feed-age">{relTime(r.at)}</span>
              <span className={`feed-tag ${r.settled ? "ok" : ""}`}>{r.settled ? "settled" : "pending"}</span>
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}
