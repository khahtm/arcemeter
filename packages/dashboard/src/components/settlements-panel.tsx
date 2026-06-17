/** Settlement history: each net tx that collapsed many receipts, with explorer links. */

import type { GatewayConfig } from "../gateway-api.ts";
import type { DerivedSettlement } from "../metrics.ts";
import { short, usd6, relTime } from "../ui-format.ts";
import type { Selection } from "./detail-drawer.tsx";

export function SettlementsPanel(props: { settlements: DerivedSettlement[]; config: GatewayConfig | null; onSelect: (s: Selection) => void }) {
  const { settlements, config, onSelect } = props;
  return (
    <section className="card">
      <div className="card-head"><h3>Settlements on Arc</h3><span className="card-badge">{settlements.length}</span></div>
      <div className="settle-list">
        {settlements.length === 0 && <div className="empty">Nothing settled yet.</div>}
        {settlements.map((s) => {
          const url = config?.explorerTxBase ? `${config.explorerTxBase}${s.txHash}` : null;
          return (
            <div className="settle-row clickable" key={s.txHash} onClick={() => onSelect({ kind: "settlement", id: s.txHash, label: short(s.txHash) })}>
              <div className="settle-row-main">
                <span className="settle-amt">{usd6(s.total)}</span>
                <span className="settle-count">{s.count} calls → {short(s.provider)}</span>
              </div>
              <div className="settle-row-meta">
                <span className="settle-age">{relTime(s.at)} ago</span>
                {url ? (
                  <a href={url} target="_blank" rel="noreferrer" className="settle-tx" onClick={(e) => e.stopPropagation()}>{short(s.txHash)} ↗</a>
                ) : (
                  <code className="settle-tx">{short(s.txHash)}</code>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
