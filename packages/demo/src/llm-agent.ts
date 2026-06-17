/**
 * Real LLM agent for the M5 money-shot. Connects to the running gateway over
 * Streamable HTTP MCP, reads tool prices, and lets Claude decide which metered
 * tools to call to complete a task. Each call is paid via a signed authorization.
 *
 * Requires: ANTHROPIC_API_KEY, AGENT_PRIVATE_KEY, ESCROW_ADDRESS, a running gateway
 * (`pnpm gateway`), a running metered tool (`pnpm demo:tool`), and a funded agent key.
 *
 * The deterministic correctness proof is `pnpm demo:e2e` — this script is the demo.
 */

import Anthropic from "@anthropic-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  accountFromPrivateKey,
  loadDotenv,
  loadEnv,
  makePublicClient,
  makeWalletClient,
  parseUsdc,
} from "@arcmeter/shared";
import { ArcMeterAgent } from "./agent-sdk.ts";
import { runScriptedMockAgent } from "./scripted-mock-agent.ts";

const TASK =
  "Research the topic 'USDC on Arc' by issuing 3-5 premium_search queries with varied wording, " +
  "then give me a 2-sentence synthesis. Use the premium_search tool for each query.";

async function main(): Promise<void> {
  loadDotenv();
  const env = loadEnv();

  // No keys? Run the scripted mock agent (ARCMETER_MOCK=1, or simply no Anthropic key)
  // so the money-shot works with no chain and no API key.
  if (env.mockMode || !env.anthropicApiKey) {
    console.log("[demo:agent] mock mode — scripted agent (no Anthropic key / no chain).");
    await runScriptedMockAgent(env);
    return;
  }

  if (!env.agentPrivateKey) throw new Error("Set AGENT_PRIVATE_KEY (funded) to run the LLM agent.");
  if (!env.escrowAddress) throw new Error("Set ESCROW_ADDRESS (deploy via M1) to run the LLM agent.");

  const account = accountFromPrivateKey(env.agentPrivateKey);
  const publicClient = makePublicClient(env.rpcUrl, env.explorerUrl);
  const walletClient = makeWalletClient(env.rpcUrl, account, env.explorerUrl);

  const transport = new StreamableHTTPClientTransport(
    new URL(`http://localhost:${env.gatewayHttpPort}/mcp`),
  );
  const mcpClient = new Client({ name: "arcmeter-llm-agent", version: "0.1.0" });
  await mcpClient.connect(transport);

  const arc = new ArcMeterAgent({
    mcpClient,
    walletClient,
    publicClient,
    account,
    chainId: env.chainId,
    escrowAddress: env.escrowAddress,
    usdcAddress: env.usdcErc20Address,
  });

  const tools = await arc.listTools();
  console.log(`Agent ${account.address}`);
  for (const t of tools) console.log(`  tool ${t.name} @ ${t.pricing.amount} base units/${t.pricing.unit}`);

  // Fund a small escrow for the session ($0.10).
  console.log("Funding escrow $0.10 ...");
  await arc.fundEscrow(parseUsdc("0.10"));

  const anthropic = new Anthropic({ apiKey: env.anthropicApiKey });
  const anthropicTools = tools.map((t) => ({
    name: t.name,
    description: `${t.description} [price: ${t.pricing.amount} USDC base units per ${t.pricing.unit}]`,
    input_schema: { type: "object" as const, properties: { query: { type: "string" } }, required: ["query"] },
  }));

  const messages: Anthropic.MessageParam[] = [{ role: "user", content: TASK }];
  let totalCharged = 0n;

  for (let turn = 0; turn < 8; turn++) {
    const resp = await anthropic.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 1024,
      tools: anthropicTools,
      messages,
    });
    messages.push({ role: "assistant", content: resp.content });

    const toolUses = resp.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (toolUses.length === 0) {
      const text = resp.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlock).text);
      console.log("\n=== Agent synthesis ===\n" + text.join("\n"));
      break;
    }

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const tu of toolUses) {
      const args = tu.input as Record<string, unknown>;
      const outcome = await arc.callTool(tu.name, args);
      if (outcome.isError) {
        console.log(`  ✗ ${tu.name}(${JSON.stringify(args)}) -> ${outcome.paymentRequired?.code}`);
        results.push({
          type: "tool_result",
          tool_use_id: tu.id,
          content: `Payment required: ${outcome.paymentRequired?.message ?? "rejected"}`,
          is_error: true,
        });
      } else {
        totalCharged += BigInt(outcome.charge?.amount ?? "0");
        console.log(`  ✓ ${tu.name}(${JSON.stringify(args)}) -> charged ${outcome.charge?.display}`);
        results.push({
          type: "tool_result",
          tool_use_id: tu.id,
          content: JSON.stringify(outcome.content),
        });
      }
    }
    messages.push({ role: "user", content: results });
  }

  console.log(`\nTotal charged this session: ${totalCharged} base units. Hit the dashboard 'Settle on Arc' to settle.`);
  await mcpClient.close();
}

main().catch((err) => {
  console.error("LLM agent failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
