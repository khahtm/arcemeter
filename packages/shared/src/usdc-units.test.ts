import { describe, expect, it } from "vitest";
import { ONE_USDC, chargeForUnits, formatUsdc, parseUsdc } from "./usdc-units.js";

describe("usdc-units", () => {
  it("parses whole and fractional USDC to 6-dec base units", () => {
    expect(parseUsdc("1")).toBe(1_000_000n);
    expect(parseUsdc("1.25")).toBe(1_250_000n);
    expect(parseUsdc("0.001")).toBe(1_000n);
    expect(parseUsdc("0.000001")).toBe(1n);
    expect(ONE_USDC).toBe(1_000_000n);
  });

  it("rejects >6 decimals rather than silently truncating money", () => {
    expect(() => parseUsdc("0.0000001")).toThrow(/precision/);
    expect(() => parseUsdc("abc")).toThrow(/Invalid/);
    expect(() => parseUsdc("-1")).toThrow(/Invalid/);
  });

  it("formats base units back to decimal string (roundtrip)", () => {
    expect(formatUsdc(1_250_000n)).toBe("1.250000");
    expect(formatUsdc(1_000n)).toBe("0.001000");
    expect(formatUsdc(0n)).toBe("0.000000");
    for (const s of ["0.001", "5", "999.999999"]) {
      expect(formatUsdc(parseUsdc(s))).toBe(Number(s).toFixed(6));
    }
  });

  it("multiplies per-unit charge with no float drift", () => {
    expect(chargeForUnits(1_000n, 50)).toBe(50_000n);
    expect(chargeForUnits(333n, 3)).toBe(999n);
    expect(() => chargeForUnits(1n, -1)).toThrow();
    expect(() => chargeForUnits(1n, 1.5)).toThrow();
  });
});
