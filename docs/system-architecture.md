# System Architecture

## Overview

ArcMeter meters AI-agent tool calls at the MCP layer and settles them in USDC on Arc. Two on-chain moments (deposit, net settlement); everything between is off-chain accounting bounded by per-call agent signatures.

## Components

| Package | Responsibility |
|---------|----------------|
| `shared` | EIP-712 `CallAuthorization` (sign/verify/wire), pricing `_meta` schema, USDC 6-dec money helpers, Arc chain + viem clients, env loader |
| `contracts` | `Escrow.sol` — ERC-20 USDC escrow, signature-bounded net `settle()`, nonce replay + deadline + max-amount guards, reentrancy guard. `MockUSDC` for local/test |
| `gateway` | MCP server (stdio + Streamable HTTP), tool registry w/ pricing, SQLite ledger, deposit-event listener, payment gate, settlement worker, dashboard API + SSE |
| `demo` | metered tool API, agent SDK, real LLM agent, deterministic E2E reconciliation |
| `dashboard` / `landing` | live SSE dashboard; marketing page |

## Call flow (metered `tools/call`)

```
agent builds CallAuthorization {agent, provider, toolId, maxAmount, nonce, deadline}
  -> signs EIP-712 (domain: ArcMeter/1/chainId/escrow)
  -> MCP tools/call with auth in params._meta["io.arcmeter/authorization"]
gateway preAuthorize:
  toolId+provider match -> deadline -> signature -> nonce unused
  -> per-call policy -> daily cap -> ledger.available >= maxAmount
  (fail -> structured PAYMENT_REQUIRED + top-up signal, no debit)
gateway forwards to upstream adapter (charge ONLY on success)
gateway settleLocal: charge = per_call amount | per_unit amount*units (capped at maxAmount)
  -> persist Receipt {auth, actualAmount, signature, resultHash} -> debit ledger
  -> emit receipt + maybe low-balance event
```

## Money flow

```
deposit():  agent approve(escrow) -> escrow.transferFrom -> balanceOf[agent] += amount
             -> Deposit event -> listener credits off-chain ledger (idempotent on tx+logIndex)
calls:       ledger.spent += actualAmount (no chain tx)
settle():    settler batches unsettled receipts per provider -> ONE settle(Settlement[]) tx
             -> per item: verify sig, mark nonce, balanceOf[agent] -= amount, transfer to provider
             -> ledger marks receipts settled
```

## Critical invariants

- **6-decimal money everywhere.** Escrow uses USDC ERC-20 interface (6-dec), never native (18-dec). All amounts bigint base units; no floats.
- **Charge ≤ signed maxAmount**, enforced both off-chain (gate) and on-chain (`settle`).
- **Single-use nonce**, enforced off-chain (ledger receipts) and on-chain (`usedNonce` mapping).
- **Ledger reconciles to on-chain to the base unit** after settlement (proven by `pnpm demo:e2e`).
- **Off-chain balance only.** Every `tools/call` reads the SQLite ledger, never an RPC query.

## Trust model (v1)

Gateway is a semi-trusted settler. Agent signatures cap each charge → the gateway cannot overcharge beyond `maxAmount`, replay nonces, or settle past the deadline. Known gap: an agent can `withdraw()` before settlement (no on-chain lien) — not exploitable in the single-party demo; v2 = payment channels / settler-acked withdrawals.

## Persistence

`node:sqlite` (embedded, no native build). Tables: `balances` (deposited/spent, INTEGER read as BigInt), `deposits` (audit + idempotency), `receipts` (audit + settlement input), `cursor` (last processed block).
