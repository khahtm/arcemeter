/**
 * Registry of metered tools the gateway exposes over MCP. Each entry binds an
 * MCP tool schema + ArcMeter pricing + the upstream adapter that does the work.
 */

import {
  type ToolPricing,
  type PricingMeta,
  makePricingMeta,
  toolIdFromName,
} from "@arcmeter/shared";
import type { Hex } from "viem";
import type { UpstreamAdapter } from "./upstream-adapter.js";

export interface MeteredTool {
  name: string;
  description: string;
  /** JSON Schema for the tool's arguments. */
  inputSchema: Record<string, unknown>;
  pricing: ToolPricing;
  upstream: UpstreamAdapter;
}

/** The MCP-facing tool descriptor (what `tools/list` returns), with pricing under _meta. */
export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  _meta: PricingMeta;
}

export class ToolRegistry {
  private readonly tools = new Map<string, MeteredTool>();

  register(tool: MeteredTool): void {
    this.tools.set(tool.name, tool);
  }

  get(name: string): MeteredTool | undefined {
    return this.tools.get(name);
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  toolId(name: string): Hex {
    return toolIdFromName(name);
  }

  /** MCP descriptors with pricing metadata attached under `_meta`. */
  describe(): McpToolDescriptor[] {
    return [...this.tools.values()].map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      _meta: makePricingMeta(t.pricing),
    }));
  }
}
