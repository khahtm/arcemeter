/** Agents table: escrow balance, spend, and a remaining-balance meter per agent. */

import type { AgentView } from "../gateway-api.ts";
import { short, usd6 } from "../ui-format.ts";
import type { Selection } from "./detail-drawer.tsx";

export function AgentsPanel(props: { agents: AgentView[]; liveAgent: string | null; onSelect: (s: Selection) => void }) {
  const { agents, liveAgent, onSelect } = props;
  const live = liveAgent?.toLowerCase();
  return (
    <section className="card">
      <div className="card-head"><h3>Agent escrows</h3><span className="card-badge">{agents.length}</span></div>
      <div className="agent-list">
        {agents.length === 0 && <div className="empty">No funded agents.</div>}
        {agents.map((a) => {
          const isLive = a.agent.toLowerCase() === live;
          return (
            <div className={`agent-row clickable ${isLive ? "live" : ""}`} key={a.agent} onClick={() => onSelect({ kind: "agent", id: a.agent, label: short(a.agent) })}>
              <div className="agent-id">
                <code>{short(a.agent)}</code>
                {isLive && <span className="live-tag">live</span>}
              </div>
              <div className="agent-meter">
                <div className="meter"><div className="fill" style={{ width: `${Math.max(0, Math.min(1, a.ratio)) * 100}%` }} /></div>
              </div>
              <div className="agent-nums">
                <span className="agent-avail">{usd6(a.available)}</span>
                <span className="agent-spent">spent {usd6(a.spent)}</span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
