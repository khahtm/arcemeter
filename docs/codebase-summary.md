# Codebase Summary

Monorepo (pnpm workspaces). TS run via `tsx`; `shared` builds to `dist` (it's a library); contracts via Foundry.

## Key files

### shared
- `usdc-units.ts` — parse/format/multiply 6-dec USDC base units (bigint, no floats)
- `eip712-call-authorization.ts` — CallAuthorization types, sign/verify/recover, wire envelope, `toolIdFromName`, `randomNonce`
- `pricing-schema.ts` — `ToolPricing` + `_meta` key `io.arcmeter/pricing` + validation
- `arc-chain.ts` — Arc chain def (id 5042002), public/wallet client factories
- `escrow-abi.ts` / `usdc-erc20-abi.ts` — ABIs (escrow ABI generated from Foundry artifact)
- `env-config.ts` — `.env` loader (walks up for monorepo root) + typed config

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
- `settlement-worker.ts` — batch per provider → net `settle()` tx; filter expired; mark settled
- `event-hub.ts` / `dashboard-api.ts` — SSE + balances/receipts/settle endpoints
- `gateway-runtime.ts` — wires it all; null → proxy mode. `server-entry.ts` — stdio + HTTP

### demo
- `agent-sdk.ts` — `ArcMeterAgent`: listTools, fundEscrow, callTool (sign + attach `_meta`)
- `metered-tool-server.ts` — upstream tool API
- `llm-agent.ts` — Claude-driven money-shot agent (HTTP MCP)
- `e2e-reconciliation.ts` — Anvil + deploy + 50 calls + settle + reconcile assertions

### dashboard / landing
- `dashboard/src/Dashboard.tsx` + `gateway-api.ts` — split-screen SSE dashboard
- `landing/index.html` + `src/*` — marketing page

## Commands
`pnpm demo:e2e` (local proof) · `pnpm test` / `pnpm test:contracts` · `pnpm gateway` · `pnpm demo:tool` · `pnpm dashboard` · `pnpm landing` · `pnpm demo:agent` · `pnpm smoke`

## Test status
contracts 14/14 (incl fuzz) · shared 9/9 · gateway 8/8 · E2E reconciliation passing.
