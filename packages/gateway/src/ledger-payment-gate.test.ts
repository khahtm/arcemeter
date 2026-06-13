import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createWalletClient, http, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  AUTHORIZATION_META_KEY,
  type CallAuthorization,
  randomNonce,
  signCallAuthorization,
  toWireEnvelope,
  toolIdFromName,
} from "@arcmeter/shared";
import { buildMcpServer } from "./mcp-server.js";
import { ToolRegistry } from "./tool-registry.js";
import { Ledger } from "./ledger.js";
import { LedgerPaymentGate } from "./ledger-payment-gate.js";

const CHAIN_ID = 5042002;
const ESCROW = "0x1111111111111111111111111111111111111111" as Address;
const AGENT_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as const;
const PROVIDER = "0x2222222222222222222222222222222222222222" as Address;

const account = privateKeyToAccount(AGENT_PK);
const wallet = createWalletClient({ account, transport: http("http://localhost:8545") });

function makeRegistry() {
  const registry = new ToolRegistry();
  registry.register({
    name: "premium_search",
    description: "test",
    inputSchema: { type: "object", properties: { query: { type: "string" } } },
    pricing: { model: "per_call", amount: "1000", unit: "call", currency: "USDC", provider: PROVIDER },
    upstream: async (args) => ({ content: { echoed: args.query } }),
  });
  return registry;
}

async function authMeta(over: Partial<CallAuthorization> = {}) {
  const auth: CallAuthorization = {
    agent: account.address,
    provider: PROVIDER,
    toolId: toolIdFromName("premium_search"),
    maxAmount: 1000n,
    nonce: randomNonce(),
    deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
    ...over,
  };
  const sig = await signCallAuthorization(wallet, account, auth, CHAIN_ID, ESCROW);
  return { meta: { [AUTHORIZATION_META_KEY]: toWireEnvelope(auth, sig) }, auth };
}

let ledger: Ledger;

async function connect(): Promise<Client> {
  const gate = new LedgerPaymentGate({
    ledger,
    chainId: CHAIN_ID,
    escrowAddress: ESCROW,
    policy: { perCallMax: 100000n, dailyCap: 5000000n },
    lowBalanceThreshold: 0.2,
  });
  const server = buildMcpServer({ registry: makeRegistry(), gate });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(ct);
  return client;
}

beforeEach(() => {
  ledger = new Ledger(":memory:");
});
afterEach(() => ledger.close());

describe("M3 ledger + authorization + gating", () => {
  it("debits the ledger and persists a receipt on a valid authorized call", async () => {
    ledger.creditDeposit(account.address, 500000n, "0xdep1", 0, 1n);
    const client = await connect();
    const { meta, auth } = await authMeta();

    const res = await client.callTool({ name: "premium_search", arguments: { query: "x" }, _meta: meta });
    expect(res.isError).toBeFalsy();
    expect((res._meta as any)["io.arcmeter/charge"]).toMatchObject({ metered: true, charged: "1000" });

    const bal = ledger.getBalance(account.address);
    expect(bal.spent).toBe(1000n);
    expect(bal.available).toBe(499000n);

    const receipts = ledger.listReceipts();
    expect(receipts).toHaveLength(1);
    expect(receipts[0]!.nonce).toBe(auth.nonce);
    expect(receipts[0]!.actualAmount).toBe(1000n);
    expect(receipts[0]!.signature).toBe(meta[AUTHORIZATION_META_KEY].signature);
  });

  it("cleanly rejects an under-funded agent with a top-up signal (no debit, no receipt)", async () => {
    ledger.creditDeposit(account.address, 500n, "0xdep2", 0, 1n); // < maxAmount 1000
    const client = await connect();
    const { meta } = await authMeta();
    const res = await client.callTool({ name: "premium_search", arguments: { query: "x" }, _meta: meta });

    expect(res.isError).toBe(true);
    const signal = (res._meta as any)["io.arcmeter/payment_required"];
    expect(signal.code).toBe("INSUFFICIENT_BALANCE");
    expect(signal.topUpNeeded).toBe("500");
    expect(ledger.listReceipts()).toHaveLength(0);
    expect(ledger.getBalance(account.address).spent).toBe(0n);
  });

  it("rejects nonce replay", async () => {
    ledger.creditDeposit(account.address, 500000n, "0xdep3", 0, 1n);
    const client = await connect();
    const { meta } = await authMeta();
    const ok = await client.callTool({ name: "premium_search", arguments: { query: "x" }, _meta: meta });
    expect(ok.isError).toBeFalsy();
    const replay = await client.callTool({ name: "premium_search", arguments: { query: "x" }, _meta: meta });
    expect(replay.isError).toBe(true);
    expect((replay._meta as any)["io.arcmeter/payment_required"].code).toBe("NONCE_REUSED");
  });

  it("rejects a forged signature (wrong signer)", async () => {
    ledger.creditDeposit(account.address, 500000n, "0xdep4", 0, 1n);
    const client = await connect();
    const { meta } = await authMeta();
    // tamper the signature
    meta[AUTHORIZATION_META_KEY].signature = ("0x" + "11".repeat(65)) as `0x${string}`;
    const res = await client.callTool({ name: "premium_search", arguments: { query: "x" }, _meta: meta });
    expect(res.isError).toBe(true);
    expect((res._meta as any)["io.arcmeter/payment_required"].code).toBe("INVALID_SIGNATURE");
  });

  it("rejects per-call policy violation (maxAmount over limit)", async () => {
    ledger.creditDeposit(account.address, 10_000_000n, "0xdep5", 0, 1n);
    const client = await connect();
    const { meta } = await authMeta({ maxAmount: 200000n }); // > perCallMax 100000
    const res = await client.callTool({ name: "premium_search", arguments: { query: "x" }, _meta: meta });
    expect(res.isError).toBe(true);
    expect((res._meta as any)["io.arcmeter/payment_required"].code).toBe("POLICY_PER_CALL_EXCEEDED");
  });
});
