/**
 * Shared validation for the optional from/to date-range query params,
 * aligned with the client period contract (src/lib/period.ts): both bounds
 * are required together, must be calendar-valid dates (2026-02-30 is
 * invalid), and `from` must not be after `to`. The discriminated result
 * makes a range without a valid end unrepresentable for callers: `range` is
 * non-null only on the ok branch with both bounds present.
 */
import { isDateString } from "../src/lib/period";

export type DateRangeRead =
  | { ok: true; range: { from: string; to: string } | null }
  | { ok: false; range: null };

/** Minimal structural slice of the Hono context this helper needs. */
export interface RangeQuerySource {
  req: { query(name: string): string | undefined };
}

export function readRange(c: RangeQuerySource): DateRangeRead {
  const from = c.req.query("from");
  const to = c.req.query("to");
  if (from == null && to == null) return { ok: true, range: null };
  if (from == null || to == null) return { ok: false, range: null };
  if (!isDateString(from) || !isDateString(to) || to < from) {
    return { ok: false, range: null };
  }
  return { ok: true, range: { from, to } };
}
