/**
 * USDC money helpers. All money is the ERC-20 interface of Arc USDC = 6 decimals.
 * Internal representation is ALWAYS bigint base units. Never use floats for money.
 *
 * 1 USDC = 1_000_000 base units. `1000` base units = $0.001.
 */

export const USDC_DECIMALS = 6;
export const ONE_USDC = 10n ** BigInt(USDC_DECIMALS); // 1_000_000n

/**
 * Parse a human decimal USDC string ("1.25", "0.001") into bigint base units.
 * Rejects more than 6 fractional digits rather than silently truncating money.
 */
export function parseUsdc(amount: string): bigint {
  const trimmed = amount.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`Invalid USDC amount: "${amount}"`);
  }
  const [whole = "0", frac = ""] = trimmed.split(".");
  if (frac.length > USDC_DECIMALS) {
    throw new Error(
      `USDC supports max ${USDC_DECIMALS} decimals, got "${amount}" (would lose precision)`,
    );
  }
  const fracPadded = frac.padEnd(USDC_DECIMALS, "0");
  return BigInt(whole) * ONE_USDC + BigInt(fracPadded || "0");
}

/** Format bigint base units back to a human decimal string ("1.250000"). */
export function formatUsdc(baseUnits: bigint): string {
  const neg = baseUnits < 0n;
  const abs = neg ? -baseUnits : baseUnits;
  const whole = abs / ONE_USDC;
  const frac = (abs % ONE_USDC).toString().padStart(USDC_DECIMALS, "0");
  return `${neg ? "-" : ""}${whole}.${frac}`;
}

/** Multiply a per-unit price by an integer unit count (per_unit pricing). */
export function chargeForUnits(amountPerUnit: bigint, unitsConsumed: number): bigint {
  if (!Number.isInteger(unitsConsumed) || unitsConsumed < 0) {
    throw new Error(`unitsConsumed must be a non-negative integer, got ${unitsConsumed}`);
  }
  return amountPerUnit * BigInt(unitsConsumed);
}
