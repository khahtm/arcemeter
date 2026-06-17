# ArcMeter — Agent Metering MCP Gateway

An MCP server that sits between an AI agent and any tool/API, charging **per call in USDC settled on Arc**. The differentiator vs x402: metering happens at the **MCP layer**, so the price lives in the tool schema and calls are gated *before* execution.

```
agent ──signs EIP-712──▶ MCP gateway ──verify+gate (off-chain ledger)──▶ upstream tool
                              │
        many calls ──────────┴────────▶ ONE net settle() tx on Arc ──▶ provider paid
```

On-chain activity happens at exactly two moments: **deposit** to escrow, and a periodic **net settlement**. Everything between is off-chain accounting bounded by per-call agent signatures.

## Status

v1 testnet reference implementation. All milestones M0–M6 implemented; local test suites green.

| What | How it's proven |
|------|-----------------|
| Escrow contract | `forge test` — 14 tests incl. fuzz (deposit, withdraw, settle, replay, deadline, over-max, wrong-signer) |
| Gateway (MCP + pricing) | vitest — tools/list price + tools/call proxy |
| Ledger + gating | vitest — debit, top-up rejection, replay, invalid-sig, policy |
| Full loop reconciliation | `pnpm demo:e2e` — Anvil deploy + 50 metered calls + net settle, on-chain == off-chain ledger to the base unit |

> Deploying to **Arc testnet** and running the **real LLM agent** need funded keys / an Anthropic API key. For a keyless run, `ARCMETER_MOCK=1` drives the entire split-screen demo against a mock chain with a scripted agent — see "Mock mode" below.

## Key design decisions

1. **USDC ERC-20 interface (6 decimals), not native `msg.value`.** Arc's USDC exposes two interfaces over one balance: native (18-dec, gas) and ERC-20 (6-dec). They must not be mixed. The escrow uses the ERC-20 interface end-to-end (`approve` + `transferFrom`), keeping all money 6-dec (`1000` base units = `$0.001`). *(This corrects PRD §7, which specified native `msg.value` — that would mismatch every amount by 10¹².)*
2. **`Settlement` struct carries `maxAmount`.** The EIP-712 digest is signed over the agent's `maxAmount` ceiling, so `settle()` needs it to verify the signature; `amount` (actual charge) must be `<= maxAmount`. *(Adds the field PRD §7 omitted.)*
3. **Off-chain ledger via `node:sqlite`** (instead of `better-sqlite3`) — same embedded SQLite, no native build step.
4. **Withdraw-race deferred to v2.** An agent could `withdraw()` before the settler batches `settle()`, since the escrow has no lien on authorized-but-unsettled funds. Not exploitable in the v1 single-party demo (operator == provider); hardening (payment channels / settler-acked withdrawals) is the documented v2 path.

## Layout

```
packages/
  shared/     EIP-712 CallAuthorization, pricing _meta schema, USDC 6-dec money helpers, Arc chain config, env loader
  contracts/  Foundry — Escrow.sol (ERC-20 escrow + signature-bounded net settlement) + MockUSDC + tests + deploy
  gateway/    MCP server, tool registry, SQLite ledger, deposit listener, payment gate, settlement worker, dashboard API
  demo/       metered tool API, agent SDK, real LLM agent, deterministic E2E reconciliation
  dashboard/  Vite+React live dashboard (SSE): escrow down, provider up, receipts, "Settle on Arc"
  landing/    marketing landing page
```

## Prerequisites

- Node 20+ (uses the `node:sqlite` builtin), pnpm
- [Foundry](https://book.getfoundry.sh/) (`forge`, `cast`, `anvil`)

## Setup

```bash
pnpm install
pnpm build                       # builds @arcmeter/shared (others run via tsx)
cp .env.example .env             # fill in keys for Arc testnet runs (not needed for local E2E)
cd packages/contracts && forge install foundry-rs/forge-std --no-git && cd ../..
```

## Run the local proof (no keys, no network)

```bash
pnpm demo:e2e
```
Spins up Anvil, deploys MockUSDC + Escrow, funds an escrow, makes 50 signed metered calls, net-settles, and asserts the on-chain balances reconcile with the off-chain ledger to the base unit.

## Run the tests

```bash
pnpm test                 # gateway + shared (vitest)
pnpm test:contracts       # forge test (incl. fuzz)
```

## Run the live demo (split-screen money-shot)

### Mock mode — no keys, no chain, no Anthropic (recommended for a quick look)

Set `ARCMETER_MOCK=1` (in `.env`, or inline per terminal). The gateway runs fully
metered against a **mock chain**: deposits are credited via `POST /api/mock/deposit`,
settlement produces a deterministic fake tx hash, and `pnpm demo:agent` runs a
**scripted agent** in place of the LLM. EIP-712 authorizations are still signed and
verified for real — only the chain I/O and the LLM are mocked.

```bash
ARCMETER_MOCK=1 pnpm demo:tool      # terminal 1 — metered tool API
ARCMETER_MOCK=1 pnpm gateway        # terminal 2 — gateway (metered, mock chain)
pnpm dashboard                      # terminal 3 — http://localhost:5173
ARCMETER_MOCK=1 pnpm demo:agent     # terminal 4 — scripted agent drives receipts
```
Watch receipts stream onto the dashboard, then hit **Settle on Arc** to collapse them
into one (mock) settlement. No `.env` values are required when `ARCMETER_MOCK=1`.

### Real mode (Arc testnet, needs keys)

Terminal 1 — metered tool API:
```bash
pnpm demo:tool
```
Terminal 2 — gateway (proxy mode until `ESCROW_ADDRESS` + `SETTLER_PRIVATE_KEY` are set in `.env`):
```bash
pnpm gateway
```
Terminal 3 — dashboard (proxies `/api` to the gateway):
```bash
pnpm dashboard            # http://localhost:5173
```
Terminal 4 — landing page:
```bash
pnpm landing              # http://localhost:5174
```

### Drive it with the real LLM agent (needs keys)
Set `ANTHROPIC_API_KEY`, `AGENT_PRIVATE_KEY`, and a deployed `ESCROW_ADDRESS` in `.env`, then:
```bash
pnpm demo:agent
```
The agent reads tool prices over MCP, funds a small escrow, and lets Claude decide which metered tools to call. Watch balances move on the dashboard, then hit **Settle on Arc**.

## Deploy to Arc testnet

```bash
pnpm smoke                # verifies chain id 5042002 + reads your USDC balance
cd packages/contracts
forge script script/DeployEscrow.s.sol --rpc-url $ARC_TESTNET_RPC_URL --broadcast
# copy the printed Escrow address into .env ESCROW_ADDRESS
```
Fund keys from the [Circle faucet](https://faucet.circle.com) (select Arc Testnet). USDC is the native gas token; read `decimals()` from the ERC-20 interface (expect 6).

> The RPC URL in `.env.example` is unverified against live docs — confirm the real endpoint via Circle's `use-arc` skill / docs.arc.io before relying on it.

## 60-second demo script

1. Open the **landing page** — explain: price lives in the tool schema, metered before execution.
2. Open the **dashboard** — agent escrow on the left, provider on the right.
3. Run `pnpm demo:agent` — receipts stream in, escrow ticks down, provider accrues.
4. Hit **Settle on Arc** — thousands of calls collapse into one tx; click the explorer link.
5. Point out: agent held one asset (USDC) for both gas and payment, sub-cent per call.

## v2 (not built)

Payment channels for full trustlessness, withdraw-lien / settler-acked withdrawals, provider onboarding, x402 interop, CCTP cross-chain funding, multi-currency.
