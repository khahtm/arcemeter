/** Net settlement control: pending-to-settle headline + the "Settle on Arc" action. */

import type { GatewayConfig } from "../gateway-api.ts";
import { usd6, short } from "../ui-format.ts";

export function SettlePanel(props: {
  pendingVolume: bigint;
  pendingCount: number;
  settling: boolean;
  lowBalance: boolean;
  lastSettleTx: string | null;
  config: GatewayConfig | null;
  onSettle: () => void;
}) {
  const { pendingVolume, pendingCount, settling, lowBalance, lastSettleTx, config, onSettle } = props;
  const txUrl = lastSettleTx && config?.explorerTxBase ? `${config.explorerTxBase}${lastSettleTx}` : null;
  return (
    <section className="card settle-card">
      <div className="card-head"><h3>Net settlement</h3>{lowBalance && <span className="warn-chip">low balance</span>}</div>
      <div className="settle-big">{usd6(pendingVolume)}</div>
      <div className="settle-sub">{pendingCount} signed receipts queued → one on-chain tx</div>
      <button className="settle-btn" onClick={onSettle} disabled={settling || pendingVolume === 0n}>
        {settling ? "Settling on Arc…" : `⚡ Settle on Arc (${pendingCount})`}
      </button>
      {lastSettleTx && (
        <div className="settle-last">
          last settle{" "}
          {txUrl ? (
            <a href={txUrl} target="_blank" rel="noreferrer">{short(lastSettleTx)} ↗</a>
          ) : (
            <code>{short(lastSettleTx)}</code>
          )}
        </div>
      )}
    </section>
  );
}
