/**
 * EIP-712 CallAuthorization — signed by the agent BEFORE the gateway forwards a call.
 * Caps what can ever be charged for one call (maxAmount), is single-use (nonce),
 * and expires (deadline). This is the key safety property: a malicious gateway
 * cannot charge beyond maxAmount, replay a nonce, or settle after the deadline.
 *
 * The same struct is verified on-chain by Escrow.settle().
 */

import {
  type Account,
  type Address,
  type Hex,
  type WalletClient,
  type TypedDataDomain,
  hashTypedData,
  keccak256,
  recoverTypedDataAddress,
  stringToHex,
  verifyTypedData,
} from "viem";

export const EIP712_DOMAIN_NAME = "ArcMeter";
export const EIP712_DOMAIN_VERSION = "1";

/** The struct fields, in the exact order hashed on-chain. */
export const CALL_AUTHORIZATION_TYPES = {
  CallAuthorization: [
    { name: "agent", type: "address" },
    { name: "provider", type: "address" },
    { name: "toolId", type: "bytes32" },
    { name: "maxAmount", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export interface CallAuthorization {
  agent: Address;
  provider: Address;
  toolId: Hex; // keccak256(toolName)
  maxAmount: bigint; // USDC base units (6 dec)
  nonce: bigint;
  deadline: bigint; // unix seconds
}

export function buildDomain(chainId: number, verifyingContract: Address): TypedDataDomain {
  return {
    name: EIP712_DOMAIN_NAME,
    version: EIP712_DOMAIN_VERSION,
    chainId,
    verifyingContract,
  };
}

/** toolId = keccak256(utf8(toolName)) — matches keccak256(bytes(name)) in Solidity. */
export function toolIdFromName(name: string): Hex {
  return keccak256(stringToHex(name));
}

/** A random, collision-safe single-use nonce (256-bit). */
export function randomNonce(): bigint {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  return n;
}

export function hashCallAuthorization(
  auth: CallAuthorization,
  chainId: number,
  verifyingContract: Address,
): Hex {
  return hashTypedData({
    domain: buildDomain(chainId, verifyingContract),
    types: CALL_AUTHORIZATION_TYPES,
    primaryType: "CallAuthorization",
    message: auth,
  });
}

export async function signCallAuthorization(
  wallet: WalletClient,
  account: Account,
  auth: CallAuthorization,
  chainId: number,
  verifyingContract: Address,
): Promise<Hex> {
  return wallet.signTypedData({
    account,
    domain: buildDomain(chainId, verifyingContract),
    types: CALL_AUTHORIZATION_TYPES,
    primaryType: "CallAuthorization",
    message: auth,
  });
}

/** Returns true iff `signature` is a valid CallAuthorization signature by `auth.agent`. */
export async function verifyCallAuthorization(
  auth: CallAuthorization,
  signature: Hex,
  chainId: number,
  verifyingContract: Address,
): Promise<boolean> {
  return verifyTypedData({
    address: auth.agent,
    domain: buildDomain(chainId, verifyingContract),
    types: CALL_AUTHORIZATION_TYPES,
    primaryType: "CallAuthorization",
    message: auth,
    signature,
  });
}

export async function recoverAuthorizationSigner(
  auth: CallAuthorization,
  signature: Hex,
  chainId: number,
  verifyingContract: Address,
): Promise<Address> {
  return recoverTypedDataAddress({
    domain: buildDomain(chainId, verifyingContract),
    types: CALL_AUTHORIZATION_TYPES,
    primaryType: "CallAuthorization",
    message: auth,
    signature,
  });
}
