/**
 * Gateway entrypoint. Exposes the metered tools over two MCP transports:
 *   - stdio (for local agents / MCP clients)
 *   - Streamable HTTP at POST /mcp (stateless)
 * Plus a dashboard HTTP API (balances, receipts, SSE event stream) added in M5.
 *
 * If an Escrow + ledger are configured, the LedgerPaymentGate is wired in (M3+);
 * otherwise the gateway runs as a pure proxy (M2 behaviour).
 */

import express from "express";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { loadDotenv, loadEnv } from "@arcmeter/shared";
import { buildMcpServer } from "./mcp-server.js";
import { buildDefaultRegistry } from "./tool-config.js";
import { tryBuildLedgerGate } from "./gateway-runtime.js";

async function main(): Promise<void> {
  loadDotenv();
  const env = loadEnv();
  const registry = buildDefaultRegistry();
  const runtime = await tryBuildLedgerGate(registry);
  const gate = runtime?.gate;

  // --- stdio transport (primary MCP surface for agents) ---
  const stdioServer = buildMcpServer({ registry, gate });
  await stdioServer.connect(new StdioServerTransport());
  log(`stdio MCP transport ready${gate ? " (metered)" : " (proxy, no payment)"}`);

  // --- Streamable HTTP transport + dashboard API ---
  const app = express();
  app.use(express.json());

  app.post("/mcp", async (req, res) => {
    const httpServer = buildMcpServer({ registry, gate });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close();
      void httpServer.close();
    });
    await httpServer.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  app.get("/health", (_req, res) => res.json({ ok: true, metered: Boolean(gate) }));

  if (runtime) runtime.mountDashboardApi(app);

  app.listen(env.gatewayHttpPort, () => {
    log(`HTTP MCP + dashboard API on http://localhost:${env.gatewayHttpPort}`);
  });
}

function log(msg: string): void {
  // stdout is reserved for the stdio MCP transport; log to stderr.
  process.stderr.write(`[gateway] ${msg}\n`);
}

main().catch((err) => {
  process.stderr.write(`[gateway] FATAL: ${err instanceof Error ? err.stack : err}\n`);
  process.exit(1);
});
