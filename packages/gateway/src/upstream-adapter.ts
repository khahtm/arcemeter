/**
 * Upstream adapter: the actual work behind a metered tool. The gateway forwards
 * an authorized call here and charges based on the result. For per_unit pricing,
 * the adapter reports `unitsConsumed`.
 */

export interface UpstreamResult {
  /** Arbitrary JSON-serializable payload returned to the agent as tool content. */
  content: unknown;
  /** For per_unit pricing: integer units actually consumed (tokens, mb, ms, ...). */
  unitsConsumed?: number;
}

export type UpstreamAdapter = (args: Record<string, unknown>) => Promise<UpstreamResult>;

/** Forwards the call to an HTTP endpoint (the provider's real API). */
export function httpUpstreamAdapter(url: string): UpstreamAdapter {
  return async (args) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    if (!res.ok) {
      throw new Error(`upstream ${url} returned ${res.status}: ${await res.text()}`);
    }
    const body = (await res.json()) as { content?: unknown; unitsConsumed?: number };
    return { content: body.content ?? body, unitsConsumed: body.unitsConsumed };
  };
}
