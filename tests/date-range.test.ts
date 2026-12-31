import assert from "node:assert/strict";
import test from "node:test";
import { readRange } from "../server/dateRange";

function ctx(query: string) {
  const params = new URLSearchParams(query);
  return { req: { query: (name: string) => params.get(name) ?? undefined } };
}

test("absent from/to is ok with no range (all-time)", () => {
  assert.deepEqual(readRange(ctx("")), { ok: true, range: null });
});

test("a complete ascending calendar-valid pair is ok", () => {
  assert.deepEqual(readRange(ctx("from=2026-08-03&to=2026-08-19")), {
    ok: true,
    range: { from: "2026-08-03", to: "2026-08-19" },
  });
  assert.deepEqual(readRange(ctx("from=2026-08-19&to=2026-08-19")), {
    ok: true,
    range: { from: "2026-08-19", to: "2026-08-19" },
  });
  // Leap day in a leap year is calendar-valid.
  assert.equal(readRange(ctx("from=2024-02-29&to=2024-03-01")).ok, true);
});

test("incomplete pairs are rejected (callers respond 400)", () => {
  assert.deepEqual(readRange(ctx("from=2026-08-03")), { ok: false, range: null });
  assert.deepEqual(readRange(ctx("to=2026-08-19")), { ok: false, range: null });
});

test("calendar-invalid and inverted ranges are rejected", () => {
  // 2026 is not a leap year; Feb 30 never exists.
  assert.equal(readRange(ctx("from=2026-02-29&to=2026-03-01")).ok, false);
  assert.equal(readRange(ctx("from=2026-08-03&to=2026-02-30")).ok, false);
  assert.equal(readRange(ctx("from=2026-08-19&to=2026-08-03")).ok, false);
  assert.equal(readRange(ctx("from=2026-13-01&to=2026-08-03")).ok, false);
  assert.equal(readRange(ctx("from=summary&to=2026-08-03")).ok, false);
  assert.equal(readRange(ctx("from=2026-08-03&to=")).ok, false);
});
