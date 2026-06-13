/**
 * Builds the MCP Server. On tools/list it attaches ArcMeter pricing under _meta.
 * On tools/call it (optionally) runs the PaymentGate: verify authorization →
 * check balance/policy → forward upstream → record receipt → return result,
 * or reject with a structured top-up signal.
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  AUTHORIZATION_META_KEY,
  type AuthorizationEnvelope,
  formatUsdc,
  fromWireEnvelope,
} from "@arcmeter/shared";
import { PaymentError, type PaymentGate } from "./payment-gate.js";
import type { ToolRegistry } from "./tool-registry.js";

export interface GatewayServerOptions {
  registry: ToolRegistry;
  /** When omitted (M2), the gateway is a pure proxy with no charging. */
  gate?: PaymentGate;
  name?: string;
  version?: string;
}

export function buildMcpServer(opts: GatewayServerOptions): Server {
  const { registry, gate } = opts;
  const server = new Server(
    { name: opts.name ?? "arcmeter-gateway", version: opts.version ?? "0.1.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: registry.describe(),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name;
    const tool = registry.get(toolName);
    if (!tool) {
      return errorContent("UNKNOWN_TOOL", `No such tool: ${toolName}`);
    }
    const args = (request.params.arguments ?? {}) as Record<string, unknown>;

    // M2: no gate -> pure proxy.
    if (!gate) {
      const result = await tool.upstream(args);
      return okContent(result.content, { metered: false });
    }

    // M3+: extract the agent's signed authorization from request _meta.
    const envelope = (request.params._meta as Record<string, unknown> | undefined)?.[
      AUTHORIZATION_META_KEY
    ] as AuthorizationEnvelope | undefined;
    if (!envelope) {
      return paymentRejection(
        new PaymentError("MISSING_AUTHORIZATION", "No CallAuthorization attached to request _meta"),
        tool,
      );
    }

    let auth: ReturnType<typeof fromWireEnvelope>;
    try {
      auth = fromWireEnvelope(envelope);
    } catch {
      return paymentRejection(
        new PaymentError("INVALID_SIGNATURE", "Malformed authorization envelope"),
        tool,
      );
    }

    try {
      await gate.preAuthorize({ tool, auth: auth.auth, signature: auth.signature });
    } catch (err) {
      if (err instanceof PaymentError) return paymentRejection(err, tool);
      throw err;
    }

    // Forward upstream. On upstream failure: no charge, no receipt (D4 charge-on-success).
    const result = await tool.upstream(args);

    const { actualAmount } = await gate.settleLocal({
      tool,
      auth: auth.auth,
      signature: auth.signature,
      result,
    });

    return okContent(result.content, {
      metered: true,
      charged: actualAmount.toString(),
      chargedDisplay: `$${formatUsdc(actualAmount)}`,
      nonce: auth.auth.nonce.toString(),
    });
  });

  return server;
}

function okContent(content: unknown, meta: Record<string, unknown>) {
  const text = typeof content === "string" ? content : JSON.stringify(content);
  return {
    content: [{ type: "text" as const, text }],
    _meta: { "io.arcmeter/charge": meta },
  };
}

function errorContent(code: string, message: string) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: `[${code}] ${message}` }],
  };
}

/** Turn a PaymentError into an MCP tool error carrying a structured top-up signal. */
function paymentRejection(err: PaymentError, tool: { pricing: { provider: string } }) {
  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text: `[PAYMENT_REQUIRED:${err.code}] ${err.message}`,
      },
    ],
    _meta: {
      "io.arcmeter/payment_required": {
        code: err.code,
        message: err.message,
        provider: tool.pricing.provider,
        ...err.detail,
      },
    },
  };
}
