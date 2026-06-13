/**
 * End-to-end reconciliation proof (PRD §10). Deterministic, no LLM.
 *
 * Spins up Anvil, deploys MockUSDC + Escrow, runs the full loop in-process:
 *   fund escrow -> credit ledger from Deposit event -> 50 signed metered calls
 *   -> net settle() -> assert on-chain balances reconcile with the off-chain
 *   ledger to the base unit.
 *
 * Run: `pnpm demo:e2e` (Anvil must be on PATH; ships with Foundry).
 */

import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ESCROW_ABI, USDC_ERC20_ABI } from "@arcmeter/shared";
import {
  buildMcpServer,
  DepositEventListener,
  Ledger,
  LedgerPaymentGate,
  SettlementWorker,
  ToolRegistry,
  httpUpstreamAdapter,
} from "@arcmeter/gateway";
import { ArcMeterAgent } from "./agent-sdk.ts";
import { startMeteredTool } from "./metered-tool-server.ts";
import { ESCROW_BYTECODE, ESCROW_DEPLOY_ABI, MOCKUSDC_ABI, MOCKUSDC_BYTECODE } from "./contract-artifacts.ts";

const RPC = "http://localhost:8545";
const CHAIN_ID = 31337;
const TOOL_PORT = 8799;
const N_CALLS = 50;
const PRICE = 1000n; // $0.001 per call
const DEPOSIT = 1_000_000n; // $1.00

// Anvil deterministic accounts
const DEPLOYER_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex; // also settler
const AGENT_PK = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;

const anvilChain = defineChain({
  id: CHAIN_ID,
  name: "Anvil",
  nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});

async function main(): Promise<void> {
  const anvil = spawn("anvil", ["--port", "8545", "--silent"], { stdio: "ignore" });
  const stopTool = await startMeteredTool(TOOL_PORT);
  const ledger = new Ledger(":memory:");

  try {
    await runScenario(anvil, ledger);
    console.log("\n✅ E2E RECONCILIATION PASSED — on-chain state matches the off-chain ledger to the base unit.");
  } finally {
    ledger.close();
    stopTool();
    anvil.kill();
  }
}

async function runScenario(_anvil: ChildProcess, ledger: Ledger): Promise<void> {
  const deployer = privateKeyToAccount(DEPLOYER_PK); // == settler
  const agent = privateKeyToAccount(AGENT_PK);

  const publicClient = createPublicClient({ chain: anvilChain, transport: http(RPC) });
  const deployerWallet = createWalletClient({ account: deployer, chain: anvilChain, transport: http(RPC) });
  const agentWallet = createWalletClient({ account: agent, chain: anvilChain, transport: http(RPC) });

  await waitForChain(publicClient);
  console.log("• Anvil up, chain id", await publicClient.getChainId());

  // 1. deploy MockUSDC + mint to agent
  const usdc = await deploy(deployerWallet, publicClient, MOCKUSDC_ABI, MOCKUSDC_BYTECODE, []);
  await write(deployerWallet, publicClient, usdc, MOCKUSDC_ABI, "mint", [agent.address, DEPOSIT]);
  console.log("• MockUSDC deployed", usdc, "| minted $1.00 to agent");

  // 2. deploy Escrow(usdc, settler)
  const escrow = await deploy(deployerWallet, publicClient, ESCROW_DEPLOY_ABI, ESCROW_BYTECODE, [
    usdc,
    deployer.address,
  ]);
  console.log("• Escrow deployed", escrow, "| settler", deployer.address);

  // 3. gateway in-process: ledger + gate + registry(upstream over HTTP) + listener + worker
  const registry = new ToolRegistry();
  registry.register({
    name: "premium_search",
    description: "Premium search, metered per call.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    pricing: { model: "per_call", amount: PRICE.toString(), unit: "call", currency: "USDC", provider: deployer.address },
    upstream: httpUpstreamAdapter(`http://localhost:${TOOL_PORT}/premium_search`),
  });

  const gate = new LedgerPaymentGate({
    ledger,
    chainId: CHAIN_ID,
    escrowAddress: escrow,
    policy: { perCallMax: 100_000n, dailyCap: 5_000_000n },
    lowBalanceThreshold: 0.2,
  });

  const listener = new DepositEventListener({
    publicClient,
    escrowAddress: escrow,
    ledger,
    onError: (err) => console.error("  listener error:", err instanceof Error ? err.message : err),
  });

  const worker = new SettlementWorker({
    ledger,
    walletClient: deployerWallet,
    publicClient,
    account: deployer,
    chain: anvilChain,
    escrowAddress: escrow,
    minBatchUsdc: 0n,
    intervalSeconds: 999,
  });

  // 4. MCP client wired to the gateway
  const server = buildMcpServer({ registry, gate });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const mcpClient = new Client({ name: "e2e-agent", version: "0" });
  await mcpClient.connect(ct);

  const arc = new ArcMeterAgent({
    mcpClient,
    walletClient: agentWallet,
    publicClient,
    account: agent,
    chainId: CHAIN_ID,
    escrowAddress: escrow,
    usdcAddress: usdc,
  });

  // 5. fund escrow, then seed ledger from the on-chain Deposit event
  await arc.fundEscrow(DEPOSIT);
  await listener.syncOnce();
  const seeded = ledger.getBalance(agent.address);
  assert.equal(seeded.deposited, DEPOSIT, "ledger should credit the deposit from the chain event");
  console.log(`• Funded escrow $1.00; ledger credited ${seeded.deposited} base units`);

  // 6. make N metered calls
  const tools = await arc.listTools();
  assert.equal(tools[0]?.pricing.amount, PRICE.toString(), "agent should see the price on tools/list");
  let charged = 0n;
  for (let i = 0; i < N_CALLS; i++) {
    const out = await arc.callTool("premium_search", { query: `arc query ${i}` });
    assert.ok(!out.isError, `call ${i} should succeed: ${JSON.stringify(out.paymentRequired)}`);
    charged += BigInt(out.charge!.amount);
  }
  const afterCalls = ledger.getBalance(agent.address);
  assert.equal(charged, PRICE * BigInt(N_CALLS), "total charged off-chain");
  assert.equal(afterCalls.spent, PRICE * BigInt(N_CALLS), "ledger spent");
  assert.equal(afterCalls.available, DEPOSIT - PRICE * BigInt(N_CALLS), "ledger available");
  console.log(`• ${N_CALLS} metered calls; ledger spent ${afterCalls.spent}, available ${afterCalls.available}`);

  // 7. net settlement: one tx pays the provider, debits the agent on-chain
  const results = await worker.settleAll(true);
  assert.equal(results.length, 1, "one provider settlement");
  assert.equal(results[0]!.total, PRICE * BigInt(N_CALLS), "settled total");
  console.log(`• Settled ${results[0]!.count} calls in tx ${results[0]!.txHash}`);

  // 8. reconcile on-chain vs off-chain to the base unit
  const providerOnChain = (await publicClient.readContract({
    address: usdc,
    abi: USDC_ERC20_ABI,
    functionName: "balanceOf",
    args: [deployer.address],
  })) as bigint;
  const agentEscrowOnChain = (await publicClient.readContract({
    address: escrow,
    abi: ESCROW_ABI,
    functionName: "balanceOf",
    args: [agent.address],
  })) as bigint;

  assert.equal(providerOnChain, PRICE * BigInt(N_CALLS), "provider received exactly the settled total");
  assert.equal(agentEscrowOnChain, DEPOSIT - PRICE * BigInt(N_CALLS), "agent on-chain escrow == deposit - spent");
  assert.equal(agentEscrowOnChain, afterCalls.available, "on-chain escrow == off-chain available (reconciled)");

  // double-settle must be a no-op (all nonces now settled in the ledger -> nothing to batch)
  const second = await worker.settleAll(true);
  assert.equal(second.length, 0, "re-settle finds nothing pending");

  console.log("• Reconciliation: provider +", providerOnChain, "| agent escrow", agentEscrowOnChain);
}

// --- helpers ---

async function waitForChain(client: ReturnType<typeof createPublicClient>): Promise<void> {
  for (let i = 0; i < 50; i++) {
    try {
      await client.getBlockNumber();
      return;
    } catch {
      await sleep(200);
    }
  }
  throw new Error("Anvil did not become ready");
}

async function deploy(
  wallet: ReturnType<typeof createWalletClient>,
  publicClient: ReturnType<typeof createPublicClient>,
  abi: readonly unknown[],
  bytecode: Hex,
  args: unknown[],
): Promise<Address> {
  const hash = await wallet.deployContract({
    abi: abi as never,
    bytecode,
    args: args as never,
    account: wallet.account!,
    chain: anvilChain,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (!receipt.contractAddress) throw new Error("deploy: no contract address");
  return receipt.contractAddress;
}

async function write(
  wallet: ReturnType<typeof createWalletClient>,
  publicClient: ReturnType<typeof createPublicClient>,
  address: Address,
  abi: readonly unknown[],
  functionName: string,
  args: unknown[],
): Promise<void> {
  const hash = await wallet.writeContract({
    address,
    abi: abi as never,
    functionName,
    args: args as never,
    account: wallet.account!,
    chain: anvilChain,
  });
  await publicClient.waitForTransactionReceipt({ hash });
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

main().catch((err) => {
  console.error("\n❌ E2E FAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
