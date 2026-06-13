import { describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { createWalletClient, http } from "viem";
import {
  type CallAuthorization,
  randomNonce,
  recoverAuthorizationSigner,
  signCallAuthorization,
  toolIdFromName,
  verifyCallAuthorization,
} from "./eip712-call-authorization.js";

const CHAIN_ID = 5042002;
const ESCROW = "0x1111111111111111111111111111111111111111" as const;
// Anvil default key 0 — deterministic test account.
const AGENT_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as const;

function authFor(agent: `0x${string}`): CallAuthorization {
  return {
    agent,
    provider: "0x2222222222222222222222222222222222222222",
    toolId: toolIdFromName("premium_search"),
    maxAmount: 1_000n,
    nonce: 42n,
    deadline: 9_999_999_999n,
  };
}

describe("eip712 CallAuthorization", () => {
  const account = privateKeyToAccount(AGENT_PK);
  const wallet = createWalletClient({ account, transport: http("http://localhost:8545") });

  it("signs and verifies a valid authorization", async () => {
    const auth = authFor(account.address);
    const sig = await signCallAuthorization(wallet, account, auth, CHAIN_ID, ESCROW);
    expect(await verifyCallAuthorization(auth, sig, CHAIN_ID, ESCROW)).toBe(true);
    expect((await recoverAuthorizationSigner(auth, sig, CHAIN_ID, ESCROW)).toLowerCase()).toBe(
      account.address.toLowerCase(),
    );
  });

  it("rejects a tampered maxAmount", async () => {
    const auth = authFor(account.address);
    const sig = await signCallAuthorization(wallet, account, auth, CHAIN_ID, ESCROW);
    const tampered = { ...auth, maxAmount: auth.maxAmount + 1n };
    expect(await verifyCallAuthorization(tampered, sig, CHAIN_ID, ESCROW)).toBe(false);
  });

  it("rejects wrong verifyingContract / chain (domain binding)", async () => {
    const auth = authFor(account.address);
    const sig = await signCallAuthorization(wallet, account, auth, CHAIN_ID, ESCROW);
    expect(await verifyCallAuthorization(auth, sig, CHAIN_ID, "0x3333333333333333333333333333333333333333")).toBe(false);
    expect(await verifyCallAuthorization(auth, sig, 1, ESCROW)).toBe(false);
  });

  it("toolId is deterministic keccak of the name", () => {
    expect(toolIdFromName("premium_search")).toBe(toolIdFromName("premium_search"));
    expect(toolIdFromName("a")).not.toBe(toolIdFromName("b"));
  });

  it("randomNonce produces distinct 256-bit values", () => {
    const a = randomNonce();
    const b = randomNonce();
    expect(a).not.toBe(b);
    expect(a < 2n ** 256n).toBe(true);
  });
});
