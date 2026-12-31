import assert from "node:assert/strict";
import test from "node:test";
import {
  PERIOD_END_PARAM,
  PERIOD_PARAM,
  PPERIOD_PARAM,
  clearPeriodParams,
  formatPeriodLabel,
  periodQueryString,
  periodRange,
  readPeriodParam,
  togglePeriodParam,
  writePeriodParam,
  writePeriodRange,
} from "../src/lib/period.ts";

test("legacy bucket periods still expand to their calendar buckets", () => {
  assert.deepEqual(periodRange("2026-08-19", "week"), {
    from: "2026-08-17",
    to: "2026-08-23",
  });
  assert.deepEqual(periodRange("2026-08-19", "month"), {
    from: "2026-08-01",
    to: "2026-08-31",
  });
  assert.deepEqual(periodRange("2026-08-19", "day"), {
    from: "2026-08-19",
    to: "2026-08-19",
  });
  // The parsed-period overload agrees with the (start, unit) form.
  assert.deepEqual(periodRange("2026-08-19", "week"), periodRange({ start: "2026-08-19", unit: "week" }));
});

test("explicit range is parsed and expanded inclusively", () => {
  const parsed = readPeriodParam(
    new URLSearchParams("period=2026-08-03&pperiod=range&periodEnd=2026-08-19"),
  );
  assert.deepEqual(parsed, {
    start: "2026-08-03",
    unit: "range",
    end: "2026-08-19",
  });
  assert.deepEqual(periodRange(parsed!), {
    from: "2026-08-03",
    to: "2026-08-19",
  });
});

test("malformed explicit ranges are inactive; a valid range has a full date label", () => {
  assert.equal(
    readPeriodParam(
      new URLSearchParams("period=2026-02-29&pperiod=range&periodEnd=2026-03-01"),
    ),
    null,
  );
  assert.equal(
    readPeriodParam(
      new URLSearchParams("period=2026-08-19&pperiod=range&periodEnd=2026-08-01"),
    ),
    null,
  );
  // Range without periodEnd is inactive (never a half-range).
  assert.equal(
    readPeriodParam(new URLSearchParams("period=2026-08-03&pperiod=range")),
    null,
  );
  assert.match(formatPeriodLabel("2026-08-03", "range", "en-US", "2026-08-19"), /Aug/);
  assert.throws(() => periodRange("2026-08-03", "range", ""), RangeError);
});

test("period param writers own the URL contract (no literal writers elsewhere)", () => {
  const base = new URLSearchParams("project=demo&gran=week");

  const day = writePeriodRange(base, "2026-08-03", "2026-08-03");
  assert.equal(day.get(PERIOD_PARAM), "2026-08-03");
  assert.equal(day.get(PPERIOD_PARAM), "day");
  assert.equal(day.has(PERIOD_END_PARAM), false);
  assert.equal(day.get("project"), "demo", "unrelated params are preserved");

  const range = writePeriodRange(base, "2026-08-03", "2026-08-19");
  assert.equal(range.get(PPERIOD_PARAM), "range");
  assert.equal(range.get(PERIOD_END_PARAM), "2026-08-19");
  assert.deepEqual(readPeriodParam(range), {
    start: "2026-08-03",
    unit: "range",
    end: "2026-08-19",
  });

  // Writing a bucket period over a range drops the stale end.
  const bucket = writePeriodParam(range, { start: "2026-08-17", unit: "week" });
  assert.equal(bucket.has(PERIOD_END_PARAM), false);
  assert.deepEqual(readPeriodParam(bucket), { start: "2026-08-17", unit: "week" });

  // Clearing removes exactly the period trio.
  const cleared = clearPeriodParams(new URLSearchParams(range));
  assert.equal(cleared.has(PERIOD_PARAM), false);
  assert.equal(cleared.get("project"), "demo");
  assert.equal(periodQueryString(null), "");
  assert.equal(
    periodQueryString({ start: "2026-08-03", unit: "range", end: "2026-08-19" }),
    "period=2026-08-03&pperiod=range&periodEnd=2026-08-19",
  );
  assert.equal(
    periodQueryString({ start: "2026-08-19", unit: "day" }),
    "period=2026-08-19&pperiod=day",
  );
});

test("togglePeriodParam clears only the identical period (range end matters)", () => {
  const rangeParams = new URLSearchParams(
    "period=2026-08-03&pperiod=range&periodEnd=2026-08-19",
  );
  const same = togglePeriodParam(rangeParams, {
    start: "2026-08-03",
    unit: "range",
    end: "2026-08-19",
  });
  assert.equal(readPeriodParam(same), null);

  const differentEnd = togglePeriodParam(rangeParams, {
    start: "2026-08-03",
    unit: "range",
    end: "2026-08-20",
  });
  assert.deepEqual(readPeriodParam(differentEnd), {
    start: "2026-08-03",
    unit: "range",
    end: "2026-08-20",
  });
});
