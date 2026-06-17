/**
 * Scripted mock agent for the money-shot when running with ARCMETER_MOCK=1 (or with
 * no ANTHROPIC_API_KEY). Stands in for the real LLM: it deterministically issues a
 * spread of metered calls so the dashboard streams receipts, the escrow ticks down,
 * and the provider accrues — all with no keys, no chain, and no Anthropic API.
 *
 * Funding goes through the gateway's /api/mock/deposit instead of an on-chain deposit;
 * EIP-712 authorizations are still signed for real (offline) and verified by the gate.
 */

import {
  type ArcMeterEnv,
  MOCK_AGENT_PRIVATE_KEY,
  accountFromPrivateKey,
  formatUsdc,
  makePublicClient,
  makeWalletClient,
  parseUsdc,
} from "@arcmeter/shared";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ArcMeterAgent } from "./agent-sdk.ts";

// What a real agent would "decide" to do — varied premium_search queries plus a
// per_unit summarize call to exercise both pricing models.
const SEARCH_QUERIES = [
  "USDC on Arc gas model",
  "Arc testnet chain id and explorer",
  "net settlement with EIP-712 authorizations",
  "MCP metering pricing in the tool schema",
  "USDC 6-decimal ERC-20 interface vs native",
  "prepaid escrow vs streaming payments",
  "per-call vs per-token billing for agents",
  "off-chain ledger reconciliation",
];
const SUMMARIZE_TEXTS = [
  "ArcMeter meters AI agent tool calls per request in USDC, gating each call before " +
    "execution via a signed EIP-712 authorization, then collapsing many calls into one " +
    "net settlement transaction on Arc.",
  "The price lives in the MCP tool schema, so the agent sees the cost on tools/list and " +
    "pre-authorizes a capped charge before the call ever runs.",
];

const CALL_DELAY_MS = 1500; // pace calls so the dashboard animation is watchable
const TOPUP = "0.05"; // top up the escrow by this much when it runs low

export async function runScriptedMockAgent(env: ArcMeterEnv): Promise<void> {
  const account = accountFromPrivateKey(MOCK_AGENT_PRIVATE_KEY);
  const publicClient = makePublicClient(env.rpcUrl, env.explorerUrl);
  const walletClient = makeWalletClient(env.rpcUrl, account, env.explorerUrl);

  const transport = new StreamableHTTPClientTransport(
    new URL(`http://localhost:${env.gatewayHttpPort}/mcp`),
  );
  const mcpClient = new Client({ name: "arcmeter-mock-agent", version: "0.1.0" });
  await mcpClient.connect(transport);

  const arc = new ArcMeterAgent({
    mcpClient,
    walletClient,
    publicClient,
    account,
    chainId: env.chainId,
    escrowAddress: env.escrowAddress!,
    usdcAddress: env.usdcErc20Address,
  });

  const tools = await arc.listTools();
  console.log(`Mock agent ${account.address}`);
  for (const t of tools) console.log(`  tool ${t.name} @ ${t.pricing.amount} base units/${t.pricing.unit}`);

  // Fund a starting escrow via the gateway mock endpoint.
  console.log("Funding escrow $0.10 (mock deposit) ...");
  await mockDeposit(env, account.address, parseUsdc("0.10"));

  // Bounded for tests (ARCMETER_AGENT_ROUNDS=N), else runs continuously so the
  // dashboard streams live receipts until the process is stopped.
  const roundsEnv = Number(process.env.ARCMETER_AGENT_ROUNDS ?? "0");
  const maxRounds = roundsEnv > 0 ? roundsEnv : Infinity;
  const hasSummarize = tools.some((t) => t.name === "summarize");

  let totalCharged = 0n;
  for (let round = 0; round < maxRounds; round++) {
    await sleep(CALL_DELAY_MS);
    // Top up when the escrow can't cover a worst-case call.
    if (await needsTopUp(env, account.address)) {
      console.log(`  ↑ topping up escrow +$${TOPUP}`);
      await mockDeposit(env, account.address, parseUsdc(TOPUP));
    }

    const useSummarize = hasSummarize && round % 4 === 3;
    const outcome = useSummarize
      ? await arc.callTool("summarize", { text: SUMMARIZE_TEXTS[round % SUMMARIZE_TEXTS.length]! })
      : await arc.callTool("premium_search", { query: SEARCH_QUERIES[round % SEARCH_QUERIES.length]! });
    const label = useSummarize ? "summarize" : "premium_search";

    if (outcome.isError) {
      console.log(`  ✗ ${label} -> ${outcome.paymentRequired?.code}`);
    } else {
      totalCharged += BigInt(outcome.charge?.amount ?? "0");
      console.log(`  ✓ ${label} -> charged ${outcome.charge?.display} (session $${formatUsdc(totalCharged)})`);
    }
  }

  console.log(`\nSession charged ${totalCharged} base units ($${formatUsdc(totalCharged)}).`);
  await mcpClient.close();
}

/** True when the agent's available escrow is below a small worst-case threshold. */
async function needsTopUp(env: ArcMeterEnv, agent: string): Promise<boolean> {
  const res = await fetch(`http://localhost:${env.gatewayHttpPort}/api/balance/${agent}`);
  if (!res.ok) return false;
  const b = (await res.json()) as { available: string };
  return BigInt(b.available) < 20_000n; // < $0.02
}

/** Credit the agent's escrow balance via the gateway's mock deposit endpoint. */
async function mockDeposit(env: ArcMeterEnv, agent: string, amount: bigint): Promise<void> {
  const res = await fetch(`http://localhost:${env.gatewayHttpPort}/api/mock/deposit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ agent, amount: amount.toString() }),
  });
  if (!res.ok) {
    throw new Error(
      `mock deposit failed (${res.status}): is the gateway running with ARCMETER_MOCK=1? ${await res.text()}`,
    );
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
