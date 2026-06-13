/**
 * ArcMeter agent SDK — the agent side of the protocol. Reads tool prices over MCP,
 * funds escrow on-chain (approve + deposit), and for each call signs an EIP-712
 * CallAuthorization that caps the charge before the gateway forwards it.
 */

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  AUTHORIZATION_META_KEY,
  ESCROW_ABI,
  USDC_ERC20_ABI,
  type CallAuthorization,
  type ToolPricing,
  randomNonce,
  readPricingMeta,
  signCallAuthorization,
  toWireEnvelope,
  toolIdFromName,
} from "@arcmeter/shared";
import type { Account, Address, PublicClient, WalletClient } from "viem";

export interface AgentTool {
  name: string;
  description: string;
  pricing: ToolPricing;
}

export interface CallOutcome {
  content: unknown;
  isError: boolean;
  charge?: { amount: string; display: string; nonce: string };
  paymentRequired?: { code: string; message: string; topUpNeeded?: string };
}

export interface ArcMeterAgentOptions {
  mcpClient: Client;
  walletClient: WalletClient;
  publicClient: PublicClient;
  account: Account;
  chainId: number;
  escrowAddress: Address;
  usdcAddress: Address;
  /** authorization validity window in seconds (default 1h) */
  deadlineWindow?: number;
}

export class ArcMeterAgent {
  private toolCache = new Map<string, ToolPricing>();

  constructor(private readonly opts: ArcMeterAgentOptions) {}

  async listTools(): Promise<AgentTool[]> {
    const { tools } = await this.opts.mcpClient.listTools();
    const out: AgentTool[] = [];
    for (const t of tools) {
      const pricing = readPricingMeta(t._meta);
      if (!pricing) continue;
      this.toolCache.set(t.name, pricing);
      out.push({ name: t.name, description: t.description ?? "", pricing });
    }
    return out;
  }

  /** Approve the escrow then deposit USDC. Returns the deposit tx hash. */
  async fundEscrow(amount: bigint): Promise<`0x${string}`> {
    const { walletClient, publicClient, account, escrowAddress, usdcAddress } = this.opts;
    const chain = walletClient.chain;
    const approveTx = await walletClient.writeContract({
      address: usdcAddress,
      abi: USDC_ERC20_ABI,
      functionName: "approve",
      args: [escrowAddress, amount],
      account,
      chain,
    });
    await publicClient.waitForTransactionReceipt({ hash: approveTx });

    const depositTx = await walletClient.writeContract({
      address: escrowAddress,
      abi: ESCROW_ABI,
      functionName: "deposit",
      args: [amount],
      account,
      chain,
    });
    await publicClient.waitForTransactionReceipt({ hash: depositTx });
    return depositTx;
  }

  /** Call a metered tool: signs an authorization (capped at maxAmount) and forwards. */
  async callTool(
    name: string,
    args: Record<string, unknown>,
    opts: { maxAmount?: bigint } = {},
  ): Promise<CallOutcome> {
    const pricing = this.toolCache.get(name);
    if (!pricing) throw new Error(`Unknown/unpriced tool "${name}" — call listTools() first`);

    const maxAmount = opts.maxAmount ?? BigInt(pricing.amount);
    const auth: CallAuthorization = {
      agent: this.opts.account.address,
      provider: pricing.provider,
      toolId: toolIdFromName(name),
      maxAmount,
      nonce: randomNonce(),
      deadline: BigInt(Math.floor(Date.now() / 1000) + (this.opts.deadlineWindow ?? 3600)),
    };
    const signature = await signCallAuthorization(
      this.opts.walletClient,
      this.opts.account,
      auth,
      this.opts.chainId,
      this.opts.escrowAddress,
    );

    const res = await this.opts.mcpClient.callTool({
      name,
      arguments: args,
      _meta: { [AUTHORIZATION_META_KEY]: toWireEnvelope(auth, signature) },
    });

    const meta = (res._meta ?? {}) as Record<string, any>;
    const content = parseTextContent(res.content);
    if (res.isError) {
      const pr = meta["io.arcmeter/payment_required"];
      return {
        content,
        isError: true,
        paymentRequired: pr
          ? { code: pr.code, message: pr.message, topUpNeeded: pr.topUpNeeded }
          : undefined,
      };
    }
    const charge = meta["io.arcmeter/charge"];
    return {
      content,
      isError: false,
      charge: charge?.metered
        ? { amount: charge.charged, display: charge.chargedDisplay, nonce: charge.nonce }
        : undefined,
    };
  }
}

function parseTextContent(content: unknown): unknown {
  if (!Array.isArray(content)) return content;
  const first = content[0] as { type?: string; text?: string } | undefined;
  if (first?.type === "text" && typeof first.text === "string") {
    try {
      return JSON.parse(first.text);
    } catch {
      return first.text;
    }
  }
  return content;
}
