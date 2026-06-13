/** Arc testnet chain definition + viem client factories. */

import {
  type Account,
  type Chain,
  type PublicClient,
  type WalletClient,
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";

export const ARC_CHAIN_ID = 5042002;

/**
 * Native currency is USDC at 18 decimals (gas). NOTE: ArcMeter does all escrow
 * accounting through the USDC ERC-20 interface (6 decimals) — see usdc-units.ts.
 */
export function arcTestnet(rpcUrl: string, explorerUrl?: string): Chain {
  return defineChain({
    id: ARC_CHAIN_ID,
    name: "Arc Testnet",
    nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
    blockExplorers: explorerUrl
      ? { default: { name: "ArcScan", url: explorerUrl } }
      : undefined,
    testnet: true,
  });
}

export function makePublicClient(rpcUrl: string, explorerUrl?: string): PublicClient {
  return createPublicClient({ chain: arcTestnet(rpcUrl, explorerUrl), transport: http(rpcUrl) });
}

export function accountFromPrivateKey(pk: Hex): Account {
  return privateKeyToAccount(pk);
}

export function makeWalletClient(
  rpcUrl: string,
  account: Account,
  explorerUrl?: string,
): WalletClient {
  return createWalletClient({
    account,
    chain: arcTestnet(rpcUrl, explorerUrl),
    transport: http(rpcUrl),
  });
}
