/**
 * M0 smoke test: connect to Arc testnet, assert chain id, read the connected
 * wallet's USDC balance via the ERC-20 interface (6 decimals).
 *
 * Run: `pnpm smoke` (from repo root). Requires AGENT_PRIVATE_KEY or
 * SETTLER_PRIVATE_KEY in .env, funded from https://faucet.circle.com (Arc Testnet).
 */

import {
  ARC_CHAIN_ID,
  USDC_ERC20_ABI,
  accountFromPrivateKey,
  formatUsdc,
  loadDotenv,
  loadEnv,
  makePublicClient,
} from "../index.js";

async function main(): Promise<void> {
  loadDotenv();
  const env = loadEnv();
  const client = makePublicClient(env.rpcUrl, env.explorerUrl);

  const chainId = await client.getChainId();
  console.log(`[smoke] connected to ${env.rpcUrl}`);
  console.log(`[smoke] chain id: ${chainId}`);
  if (chainId !== ARC_CHAIN_ID) {
    throw new Error(`Expected Arc chain id ${ARC_CHAIN_ID}, got ${chainId}`);
  }

  const pk = env.agentPrivateKey ?? env.settlerPrivateKey;
  if (!pk) {
    console.log("[smoke] no AGENT/SETTLER private key set — skipping balance read.");
    console.log("[smoke] OK (chain id verified).");
    return;
  }

  const account = accountFromPrivateKey(pk);
  const [decimals, balance] = await Promise.all([
    client.readContract({
      address: env.usdcErc20Address,
      abi: USDC_ERC20_ABI,
      functionName: "decimals",
    }),
    client.readContract({
      address: env.usdcErc20Address,
      abi: USDC_ERC20_ABI,
      functionName: "balanceOf",
      args: [account.address],
    }),
  ]);

  console.log(`[smoke] wallet: ${account.address}`);
  console.log(`[smoke] USDC decimals (ERC-20): ${decimals} (expected 6)`);
  console.log(`[smoke] USDC balance: $${formatUsdc(balance as bigint)} (${balance} base units)`);
  console.log("[smoke] OK.");
}

main().catch((err) => {
  console.error("[smoke] FAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
