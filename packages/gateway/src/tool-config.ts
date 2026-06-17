/**
 * Default tool registry for the running gateway. v1 self-supplies one metered
 * tool (`premium_search`) wrapping the demo upstream API. Provider payout address
 * defaults to the settler's address derived elsewhere; here we read it from env.
 */

import { MOCK_SETTLER_ADDRESS, type ToolPricing, accountFromPrivateKey, loadEnv } from "@arcmeter/shared";
import { ToolRegistry } from "./tool-registry.js";
import { httpUpstreamAdapter } from "./upstream-adapter.js";

export function buildDefaultRegistry(): ToolRegistry {
  const env = loadEnv();
  const registry = new ToolRegistry();

  // For the v1 demo the gateway operator is also the provider (avoids two-sided
  // cold start). Payout goes to the settler address; in mock mode the agent and
  // gate must agree on this provider, so use the fixed mock settler address.
  const provider = env.settlerPrivateKey
    ? accountFromPrivateKey(env.settlerPrivateKey).address
    : env.mockMode
      ? MOCK_SETTLER_ADDRESS
      : ("0x0000000000000000000000000000000000000000" as const);

  const pricing: ToolPricing = {
    model: "per_call",
    amount: "1000", // $0.001 per call
    unit: "call",
    currency: "USDC",
    provider,
  };

  registry.register({
    name: "premium_search",
    description: "Premium web search. Charged per call in USDC, settled on Arc.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query" },
      },
      required: ["query"],
    },
    pricing,
    upstream: httpUpstreamAdapter(`http://localhost:${env.demoToolPort}/premium_search`),
  });

  // per_unit example: charged amount * unitsConsumed (tokens), capped at the signed maxAmount.
  registry.register({
    name: "summarize",
    description: "Summarize text. Charged per token consumed (per_unit) in USDC.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string", description: "Text to summarize" } },
      required: ["text"],
    },
    pricing: { model: "per_unit", amount: "10", unit: "token", currency: "USDC", provider },
    upstream: httpUpstreamAdapter(`http://localhost:${env.demoToolPort}/summarize`),
  });

  return registry;
}
