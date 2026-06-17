/** Small presentation helpers shared across dashboard components. */

export function short(s: string): string {
  if (!s) return "";
  return s.length > 12 ? `${s.slice(0, 6)}…${s.slice(-4)}` : s;
}

/** Full USDC value with 6-dec precision (for headline/terminal numbers). */
export function usd6(baseUnits: string | bigint): string {
  const n = typeof baseUnits === "bigint" ? baseUnits : BigInt(baseUnits || "0");
  const whole = n / 1_000_000n;
  const frac = (n % 1_000_000n).toString().padStart(6, "0");
  return `$${whole.toLocaleString("en-US")}.${frac}`;
}

export function relTime(unixSec: number, nowSec = Math.floor(Date.now() / 1000)): string {
  const d = Math.max(0, nowSec - unixSec);
  if (d < 60) return `${d}s`;
  if (d < 3600) return `${Math.floor(d / 60)}m`;
  if (d < 86400) return `${Math.floor(d / 3600)}h`;
  return `${Math.floor(d / 86400)}d`;
}
