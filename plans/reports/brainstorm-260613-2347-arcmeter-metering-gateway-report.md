# Brainstorm Report — ArcMeter: Agent Metering MCP Gateway

**Date:** 2026-06-13 | **Source PRD:** `C:\Users\Aster\Downloads\arcmeter-prd.md` | **Status:** Approved → planning + build

## Problem
AI agents need machine-granular pay-per-call for tools/APIs. Card rails uneconomical sub-$1. x402 operates at raw HTTP, can't see which MCP tool or its declared price. Goal: gateway on Arc testnet where an agent calls a metered tool, charged fractions of a cent against prepaid USDC escrow, provider paid via one net on-chain settlement batching thousands of calls.

## Core differentiator
Metering at the **MCP layer** — price lives in the tool schema (`_meta` extension), calls gated *before* execution. Agent sees price pre-call.

## Locked design (from PRD §3, unchanged)
Prepaid escrow + signed EIP-712 authorizations + net settlement. Off-chain ledger seeded from on-chain `Deposit` events. Agent pre-signs each call (caps maxAmount/nonce/deadline). Gateway = semi-trusted settler; signatures bound charges. USDC only. No floats for money.

## Decisions made this session (resolve PRD gaps)

### D1 — USDC interface: ERC-20 (6-dec), NOT native msg.value [SHOWSTOPPER FIX]
Arc docs: native USDC = **18 decimals**, ERC-20 interface (same balance) = **6 decimals**; docs warn against mixing. PRD §7 (`msg.value`) + §3.6 (6-dec) conflict by 10^12.
**Resolution:** Escrow uses ERC-20 interface throughout.
- `deposit(uint256 amount)` → `usdc.transferFrom(msg.sender, this, amount)` (one-time `approve` first; Permit2 optional polish).
- `settle()` → `usdc.safeTransfer(provider, amount)`, checks-effects-interactions (mark nonce + debit BEFORE transfer).
- `withdraw(amount)` → `usdc.safeTransfer`.
- Constructor takes USDC addr (`0x3600000000000000000000000000000000000000`).
- All money 6-dec everywhere (ledger, EIP-712, pricing, events). `1000 = $0.001` holds.
- Foundry tests use a `MockUSDC` (6-dec ERC-20) — Arc precompile absent in local Foundry.
- Smoke/dashboard read balance via ERC-20 `balanceOf`/`decimals()`, NOT native `getBalance`.
- Gas still paid in native USDC (shared balance); agent keeps headroom beyond escrow.

### D2 — Withdraw-race: documented, deferred to v2
Agent can sign N off-chain auths (provider works), then `withdraw()` drains escrow before settler batches `settle()`. Contract has no lien on authorized-but-unsettled funds.
**Resolution:** Not exploitable in v1 money-shot (operator == provider, §2/§3.7). On-chain locking rejected — needs a tx per authorization, breaks §3.1 off-chain accounting. Add to risks + v2 path (payment channels / settler-acked withdrawals).

### D3 — Demo agent: real LLM agent for money-shot, scripted for the E2E test
- M5 money-shot: real MCP-client LLM agent reads prices → decides → signs EIP-712 (viem) → multi-step task.
- §10 E2E test (≥50 calls, exact reconciliation): scripted + deterministic (proof-of-correctness, no LLM flakiness).

### D4 — Minor calls (decided)
- Charge timing: debit ledger + write receipt only on **successful** upstream response; upstream error/timeout = no charge.
- Nonce: agent helper uses **random uint256** (mapping supports arbitrary unique; no persisted counter).
- Batch settlement: settler pre-filters already-settled nonces from SQLite; `settle()` keeps revert-on-replay as safety net (one stale item won't nuke the batch).
- RPC URL: PRD's `rpc.testnet.arc.network` unverified — M0 confirms real endpoint from `use-arc` skill / connect-to-arc before trusting.
- Landing page: marketing page added (user request) under `packages/demo` (or `packages/landing`), self-contained, separate from the live dashboard.

## Tech stack (PRD §8, kept)
TS, Node 20+ (have 24), pnpm workspaces monorepo. MCP `@modelcontextprotocol/sdk` (stdio + Streamable HTTP). viem (EVM + EIP-712). Foundry (forge/cast). SQLite via better-sqlite3. Dashboard Vite+React, SSE. dotenv.

## Milestones (build order, PRD §9 + landing)
M0 scaffold+connectivity · M1 Escrow (ERC-20) · M2 gateway skeleton · M3 ledger+auth+gating · M4 settlement · M5 demo+dashboard+LLM agent · M6 polish + per_unit + landing page + README.

## Success metrics (PRD §10)
forge test green (incl. fuzz settle); gateway unit tests (sig verify, ledger math no-drift, policy); M3 integration vs mock upstream; E2E ≥50 calls deposit→settle, on-chain reconciles off-chain ledger to base unit. Fresh-clone demo from README.

## Risks
- x402 overlap → position MCP-native + Arc, x402-compat later.
- Circle/Anthropic may bless official MCP payment convention → keep pricing schema clean to align.
- Trust v1 → escrow + signed auths bound risk; document v2 payment-channel path.
- **Withdraw-race (D2)** → v1 demo single-party mitigates; v2 hardening documented.
- Local verification limit: cannot deploy to Arc testnet or run real LLM agent without funded keys/API — local proof = forge tests + gateway tests + scripted E2E against mock upstream + local Anvil for contract integration.

## Unresolved questions
- Real Arc testnet RPC endpoint — confirm in M0 via use-arc skill (PRD value unverified).
- Whether to use Permit2 for 1-tx deposit UX or simple approve+deposit — defaulting to approve+deposit (KISS), Permit2 deferred.
