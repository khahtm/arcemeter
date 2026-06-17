/** Typed environment config loader. Entrypoints call loadDotenv() first. */

import { config as dotenvConfig } from "dotenv";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Address, type Hex, isAddress } from "viem";
import {
  MOCK_ESCROW_ADDRESS,
  MOCK_RPC_URL,
  MOCK_USDC_ERC20_ADDRESS,
  isMockEnabled,
} from "./mock-defaults.js";

export interface ArcMeterEnv {
  rpcUrl: string;
  chainId: number;
  explorerUrl: string;
  usdcErc20Address: Address;
  escrowAddress?: Address;
  settlerPrivateKey?: Hex;
  agentPrivateKey?: Hex;
  ledgerDbPath: string;
  lowBalanceThreshold: number;
  gatewayHttpPort: number;
  policyPerCallMax: bigint;
  policyDailyCap: bigint;
  settleIntervalSeconds: number;
  settleMinBatchUsdc: bigint;
  anthropicApiKey?: string;
  demoToolPort: number;
  /** ARCMETER_MOCK=1 — run the full demo with no keys, no chain, no Anthropic. */
  mockMode: boolean;
}

/**
 * Load .env (idempotent). When no explicit path is given, walk up from cwd to find
 * the nearest .env — pnpm runs package scripts with cwd set to the package dir, so
 * the monorepo-root .env would otherwise be missed.
 */
export function loadDotenv(path?: string): void {
  if (path) {
    dotenvConfig({ path });
    return;
  }
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    const candidate = join(dir, ".env");
    if (existsSync(candidate)) {
      dotenvConfig({ path: candidate });
      return;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  dotenvConfig(); // fall back to default behaviour
}

function req(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === "") throw new Error(`Missing required env var: ${name}`);
  return v;
}

function optAddress(name: string): Address | undefined {
  const v = process.env[name];
  if (!v) return undefined;
  if (!isAddress(v)) throw new Error(`${name} is not a valid address: ${v}`);
  return v;
}

function optHex(name: string): Hex | undefined {
  const v = process.env[name];
  if (!v) return undefined;
  if (!/^0x[0-9a-fA-F]+$/.test(v)) throw new Error(`${name} must be a 0x-hex string`);
  return v as Hex;
}

export function loadEnv(): ArcMeterEnv {
  const mockMode = isMockEnabled();

  // In mock mode, the required network vars default to mock stand-ins so the demo
  // runs with an empty (or absent) .env. Real .env values still take precedence.
  const usdc = process.env.USDC_ERC20_ADDRESS || (mockMode ? MOCK_USDC_ERC20_ADDRESS : req("USDC_ERC20_ADDRESS"));
  if (!isAddress(usdc)) throw new Error(`USDC_ERC20_ADDRESS invalid: ${usdc}`);

  return {
    rpcUrl: process.env.ARC_TESTNET_RPC_URL || (mockMode ? MOCK_RPC_URL : req("ARC_TESTNET_RPC_URL")),
    chainId: Number(process.env.ARC_CHAIN_ID ?? 5042002),
    explorerUrl: process.env.ARC_EXPLORER_URL ?? "",
    usdcErc20Address: usdc,
    escrowAddress: optAddress("ESCROW_ADDRESS") ?? (mockMode ? MOCK_ESCROW_ADDRESS : undefined),
    settlerPrivateKey: optHex("SETTLER_PRIVATE_KEY"),
    agentPrivateKey: optHex("AGENT_PRIVATE_KEY"),
    ledgerDbPath: process.env.LEDGER_DB_PATH ?? "packages/gateway/data/ledger.sqlite",
    lowBalanceThreshold: Number(process.env.LOW_BALANCE_THRESHOLD ?? 0.2),
    gatewayHttpPort: Number(process.env.GATEWAY_HTTP_PORT ?? 8787),
    policyPerCallMax: BigInt(process.env.POLICY_PER_CALL_MAX ?? "100000"),
    policyDailyCap: BigInt(process.env.POLICY_DAILY_CAP ?? "5000000"),
    settleIntervalSeconds: Number(process.env.SETTLE_INTERVAL_SECONDS ?? 60),
    settleMinBatchUsdc: BigInt(process.env.SETTLE_MIN_BATCH_USDC ?? "10000"),
    anthropicApiKey: process.env.ANTHROPIC_API_KEY || undefined,
    demoToolPort: Number(process.env.DEMO_TOOL_PORT ?? 8788),
    mockMode,
  };
}
