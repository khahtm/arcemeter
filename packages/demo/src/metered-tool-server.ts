/**
 * Demo metered tool API — the "upstream" the gateway forwards authorized calls to.
 * v1 self-supplies this so there's no two-sided cold start.
 *
 *   POST /premium_search { query }            -> per_call result
 *   POST /summarize      { text }             -> per_unit result (unitsConsumed = ~tokens)
 */

import express, { type Express } from "express";
import { loadDotenv, loadEnv } from "@arcmeter/shared";

export function createMeteredToolApp(): Express {
  const app = express();
  app.use(express.json());

  app.post("/premium_search", (req, res) => {
    const query = String(req.body?.query ?? "");
    res.json({
      content: {
        query,
        results: [
          { title: `Top result for "${query}"`, url: "https://example.com/1", score: 0.98 },
          { title: `Related: ${query} on Arc`, url: "https://example.com/2", score: 0.81 },
        ],
        provider: "arcmeter-demo-search",
      },
    });
  });

  app.post("/summarize", (req, res) => {
    const text = String(req.body?.text ?? "");
    // pretend tokenization: ~1 unit per 4 chars
    const unitsConsumed = Math.max(1, Math.ceil(text.length / 4));
    res.json({
      content: { summary: text.slice(0, 80) + (text.length > 80 ? "…" : ""), tokens: unitsConsumed },
      unitsConsumed,
    });
  });

  app.get("/health", (_req, res) => res.json({ ok: true }));
  return app;
}

export function startMeteredTool(port: number): Promise<() => void> {
  return new Promise((resolve) => {
    const server = createMeteredToolApp().listen(port, () => {
      process.stderr.write(`[metered-tool] listening on http://localhost:${port}\n`);
      resolve(() => server.close());
    });
  });
}

// Direct run: `pnpm demo:tool`
const isMain = import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("metered-tool-server.ts");
if (isMain) {
  loadDotenv();
  const env = loadEnv();
  void startMeteredTool(env.demoToolPort);
}
