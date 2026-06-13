---
status: done
created: 2026-06-13
slug: arcmeter-mcp-metering-gateway
source_prd: C:/Users/Aster/Downloads/arcmeter-prd.md
brainstorm: plans/reports/brainstorm-260613-2347-arcmeter-metering-gateway-report.md
---

# ArcMeter — MCP Agent Metering Gateway

MCP server between an AI agent and any tool/API, charging per call in USDC settled on Arc testnet. Metering at the MCP layer: price lives in the tool schema, calls gated before execution. Prepaid escrow + signed EIP-712 authorizations + net on-chain settlement.

## Key decisions (see brainstorm report)
- **D1:** Escrow uses USDC **ERC-20 interface (6-dec)**, not native msg.value (Arc native = 18-dec; would mismatch by 10^12).
- **D2:** Withdraw-race documented + deferred to v2 (single-party demo mitigates).
- **D3:** Real LLM agent for M5 money-shot; scripted deterministic E2E for reconciliation test.
- **D4:** Charge on upstream success only; random uint256 nonce; settler pre-filters settled nonces; landing page added.

## Stack
TS / Node 24 / pnpm workspaces. MCP SDK (stdio + Streamable HTTP). viem. Foundry. better-sqlite3. Vite+React dashboard + landing.

## Phases
| # | Phase | Status |
|---|-------|--------|
| 00 | Scaffold + Arc connectivity | done |
| 01 | Escrow contract (ERC-20) + Foundry tests | done (14/14 incl fuzz) |
| 02 | Gateway skeleton (MCP, no payment) | done (3/3 tests) |
| 03 | Ledger + EIP-712 auth + gating | done (8/8 tests) |
| 04 | Settlement worker | done |
| 05 | Demo: metered tool + LLM agent + dashboard + E2E | done (E2E reconciles) |
| 06 | Polish: per_unit + landing page + README + docs | done |

## Layout
```
arcmeter/
  packages/
    shared/     # EIP-712 types, pricing schema, USDC unit helpers, env
    contracts/  # Foundry: Escrow.sol + MockUSDC + tests + deploy
    gateway/    # MCP server, tool registry, ledger, receipts, settlement
    demo/       # metered tool API, LLM + scripted agent, E2E
    dashboard/  # Vite+React live dashboard (SSE)
    landing/    # marketing landing page
```

## Verification reality
Local: forge test (MockUSDC + Anvil), gateway vitest (sig/ledger/policy), scripted E2E vs mock upstream on local Anvil. Arc testnet deploy + real LLM run need funded keys / API key — documented in README, not run here.
