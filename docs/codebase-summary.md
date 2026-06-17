# Codebase Summary

Monorepo (pnpm workspaces). TS run via `tsx`; `shared` builds to `dist` (it's a library); contracts via Foundry.

## Key files

### shared
- `usdc-units.ts` — parse/format/multiply 6-dec USDC base units (bigint, no floats)
- `eip712-call-authorization.ts` — CallAuthorization types, sign/verify/recover, wire envelope, `toolIdFromName`, `randomNonce`
- `pricing-schema.ts` — `ToolPricing` + `_meta` key `io.arcmeter/pricing` + validation
- `arc-chain.ts` — Arc chain def (id 5042002), public/wallet client factories
- `escrow-abi.ts` / `usdc-erc20-abi.ts` — ABIs (escrow ABI generated from Foundry artifact)
- `env-config.ts` — `.env` loader (walks up for monorepo root) + typed config; `mockMode` from `ARCMETER_MOCK`
- `mock-defaults.ts` — deterministic Anvil-account defaults for `ARCMETER_MOCK=1` (keyless/chainless demo)
- gateway `mock-seed.ts` — seeds rich historical dataset (5 agents, ~320 receipts/7 tools/3 providers, settled batches) on mock boot
- gateway `mock-scenario.ts` — auto-play heartbeat: live receipts/deposits/**rejections** in traffic waves + gated-rejection ring buffer; gate `onReject` event feeds it

### contracts
- `src/Escrow.sol` — escrow + `settle(Settlement[])`; `Settlement` carries `maxAmount` (signed ceiling) + `amount` (actual ≤ max)
- `src/mocks/MockUSDC.sol` — 6-dec ERC-20 for local/tests
- `test/Escrow.t.sol` — 14 tests incl. fuzz; `script/DeployEscrow.s.sol`

### gateway
- `mcp-server.ts` — ListTools (pricing `_meta`) + CallTool (gate → upstream → receipt)
- `tool-registry.ts` / `tool-config.ts` — registry + default tools (`premium_search` per_call, `summarize` per_unit)
- `ledger.ts` — `node:sqlite` ledger (balances, deposits, receipts, cursor)
- `ledger-payment-gate.ts` — verify + policy + balance gate; charge + receipt + low-balance
- `deposit-event-listener.ts` — seeds ledger from `Deposit` events (cursor, idempotent, `cacheTime:0`)
- `settlement-worker.ts` — batch per provider → net `settle()` tx; filter expired; mark settled. `mockTx` → fake deterministic hash, no chain write
- `event-hub.ts` / `dashboard-api.ts` — SSE (incl. `rejected` events) + balances/receipts/agents/rejections/settle endpoints; mock-only `POST /api/mock/deposit`; `ledger.listAgents()` powers `/api/agents`
- `gateway-runtime.ts` — wires it all; `mockMode` → mock chain runtime, else real, else null → proxy mode. `server-entry.ts` — stdio + HTTP

### demo
- `agent-sdk.ts` — `ArcMeterAgent`: listTools, fundEscrow, callTool (sign + attach `_meta`)
- `metered-tool-server.ts` — upstream tool API
- `llm-agent.ts` — Claude-driven money-shot agent (HTTP MCP); falls back to scripted mock agent when `mockMode`/no Anthropic key
- `scripted-mock-agent.ts` — keyless scripted agent: mock-fund + spread of metered calls (per_call + per_unit)
- `e2e-reconciliation.ts` — Anvil + deploy + 50 calls + settle + reconcile assertions

### dashboard / landing
- `dashboard/src/Dashboard.tsx` — fintech-terminal layout composing focused panels
- `use-dashboard-state.ts` — initial fetch + live SSE merge (receipts/deposits/rejections/settled) + settle trigger; `metrics.ts` — pure KPI/tool/provider-split/throughput/gas-saved/time-series/settlement derivations; `ui-format.ts` — address/USDC/relTime helpers
- `components/` — status-bar, kpi-strip (incl. on-chain-txs-saved), spend-chart (SVG), settle-panel, tool-breakdown, provider-split (SVG donut), agents-panel, security-panel (gated rejections), settlements-panel, receipts-feed, detail-drawer (drill-down by tool/agent/settlement)
- `gateway-api.ts` — typed client (config/receipts/agents/balance/settle/SSE)
- `landing/index.html` + `src/*` — marketing page

## Commands
`pnpm demo:e2e` (local proof) · `pnpm test` / `pnpm test:contracts` · `pnpm gateway` · `pnpm demo:tool` · `pnpm dashboard` · `pnpm landing` · `pnpm demo:agent` · `pnpm smoke`
Keyless live demo: prefix `gateway` / `demo:tool` / `demo:agent` with `ARCMETER_MOCK=1` (no `.env`, no chain, no Anthropic).

## Test status
contracts 14/14 (incl fuzz) · shared 9/9 · gateway 8/8 · E2E reconciliation passing.
