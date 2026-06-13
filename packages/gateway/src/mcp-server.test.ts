import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PRICING_META_KEY, readPricingMeta } from "@arcmeter/shared";
import { buildMcpServer } from "./mcp-server.js";
import { ToolRegistry } from "./tool-registry.js";

function makeRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register({
    name: "premium_search",
    description: "test search",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    pricing: {
      model: "per_call",
      amount: "1000",
      unit: "call",
      currency: "USDC",
      provider: "0x2222222222222222222222222222222222222222",
    },
    // mock upstream echoes the query back
    upstream: async (args) => ({ content: { echoed: args.query, ts: 1 } }),
  });
  return registry;
}

async function connectClient(registry: ToolRegistry): Promise<Client> {
  const server = buildMcpServer({ registry }); // M2: no gate -> proxy
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test-agent", version: "0.0.0" });
  await client.connect(clientTransport);
  return client;
}

describe("M2 gateway skeleton (no payment)", () => {
  it("tools/list exposes pricing under _meta (the differentiator)", async () => {
    const client = await connectClient(makeRegistry());
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(1);
    const tool = tools[0]!;
    expect(tool.name).toBe("premium_search");
    expect(tool._meta).toBeDefined();
    expect((tool._meta as Record<string, unknown>)[PRICING_META_KEY]).toBeDefined();
    const pricing = readPricingMeta(tool._meta);
    expect(pricing?.amount).toBe("1000");
    expect(pricing?.currency).toBe("USDC");
  });

  it("tools/call proxies to the upstream adapter and returns the result", async () => {
    const client = await connectClient(makeRegistry());
    const res = await client.callTool({ name: "premium_search", arguments: { query: "arc usdc" } });
    const content = res.content as Array<{ type: string; text: string }>;
    expect(content[0]!.type).toBe("text");
    expect(JSON.parse(content[0]!.text)).toEqual({ echoed: "arc usdc", ts: 1 });
    // M2 proxy: marked unmetered
    expect((res._meta as Record<string, unknown>)["io.arcmeter/charge"]).toMatchObject({
      metered: false,
    });
  });

  it("unknown tool returns an error result", async () => {
    const client = await connectClient(makeRegistry());
    const res = await client.callTool({ name: "nope", arguments: {} });
    expect(res.isError).toBe(true);
  });
});
