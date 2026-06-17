/** Top terminal bar: brand, chain/escrow context, live connection indicator. */

import type { GatewayConfig } from "../gateway-api.ts";
import { short } from "../ui-format.ts";

export function StatusBar(props: { config: GatewayConfig | null; connected: boolean; liveAgent: string | null }) {
  const { config, connected, liveAgent } = props;
  return (
    <header className="topbar">
      <div className="brand">
        <span className="logo">◢◣</span>
        <span className="brand-name">ArcMeter</span>
        <span className="brand-sub">agent metering terminal</span>
      </div>
      <div className="topbar-meta">
        {liveAgent && (
          <span className="meta-chip">
            <span className="meta-k">active agent</span>
            <code>{short(liveAgent)}</code>
          </span>
        )}
        <span className="meta-chip">
          <span className="meta-k">chain</span>
          <code>{config ? config.chainId : "—"}</code>
        </span>
        <span className="meta-chip">
          <span className="meta-k">escrow</span>
          <code>{config ? short(config.escrowAddress) : "—"}</code>
        </span>
        <span className={`live-dot ${connected ? "on" : ""}`}>
          <span className="dot" /> {connected ? "LIVE" : "connecting…"}
        </span>
      </div>
    </header>
  );
}
