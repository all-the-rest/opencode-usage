import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCacheGroups,
  buildCacheTrend,
  makeCacheGroupResolver,
  toCacheGroupRows,
  type CacheTrendInputRow,
} from "../server/cacheGroups";
import { familyKey } from "../server/metadata";
import {
  CACHE_TOTAL_KEY,
  CACHE_TREND_DEFAULT_SERIES,
  CACHE_TREND_MAX_SERIES,
  type CacheGroupBy,
} from "../src/lib/types";

// Two models under one provider + a second provider; usage on two days with a
// sparse cell (acme-2 has no day-2 row).
const rows: CacheTrendInputRow[] = [
  { day: "2026-08-17", provider_id: "acme", model_id: "acme-1", messageCount: 10, inputTokens: 100, cacheReadTokens: 300, cacheWriteTokens: 100 },
  { day: "2026-08-18", provider_id: "acme", model_id: "acme-1", messageCount: 5, inputTokens: 50, cacheReadTokens: 50, cacheWriteTokens: 0 },
  { day: "2026-08-17", provider_id: "acme", model_id: "acme-2", messageCount: 4, inputTokens: 40, cacheReadTokens: 10, cacheWriteTokens: 10 },
  { day: "2026-08-17", provider_id: "globex", model_id: "globex-1", messageCount: 8, inputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 },
  { day: "2026-08-18", provider_id: "globex", model_id: "globex-1", messageCount: 2, inputTokens: 10, cacheReadTokens: 90, cacheWriteTokens: 0 },
];

const groupBys: CacheGroupBy[] = ["model", "provider", "family"];

for (const groupBy of groupBys) {
  test(`cache-groups and cache-trend keys/labels align (${groupBy})`, () => {
    const resolve = makeCacheGroupResolver(groupBy);
    const groups = toCacheGroupRows(buildCacheGroups(rows, resolve));
    const groupKeys = new Set(groups.map((g) => g.key));

    // Explicitly selecting every group returns exactly the group set + total.
    const trend = buildCacheTrend(rows, resolve, {
      selectedKeys: [...groupKeys],
    });
    const trendKeys = new Set(
      trend.map((p) => p.key).filter((k) => k !== CACHE_TOTAL_KEY),
    );
    assert.deepEqual(trendKeys, groupKeys, "group/trend keys must stay aligned");

    // Labels agree between the two endpoints for every shared key.
    const trendLabelByKey = new Map(trend.map((p) => [p.key, p.label]));
    for (const group of groups) {
      assert.equal(trendLabelByKey.get(group.key), group.label);
    }

    // Total sentinel: key AND label are the shared constant, never a
    // hardcoded localized word like "Total".
    const totals = trend.filter((p) => p.key === CACHE_TOTAL_KEY);
    assert.ok(totals.length > 0);
    for (const total of totals) assert.equal(total.label, CACHE_TOTAL_KEY);

    // The per-day total is the weighted ratio over ALL rows that day.
    const byDay = new Map(
      totals.map((p) => [p.day, p] as const),
    );
    for (const day of ["2026-08-17", "2026-08-18"]) {
      const dayRows = rows.filter((r) => r.day === day);
      const input = dayRows.reduce((s, r) => s + r.inputTokens, 0);
      const read = dayRows.reduce((s, r) => s + r.cacheReadTokens, 0);
      const write = dayRows.reduce((s, r) => s + r.cacheWriteTokens, 0);
      const total = byDay.get(day);
      assert.ok(total, `total point for ${day}`);
      assert.equal(total.inputTokens, input);
      assert.equal(total.cacheReadTokens, read);
      assert.equal(total.cacheWriteTokens, write);
      assert.equal(total.cacheHitRatio, read / (input + read + write));
    }
  });
}

test("provider grouping aggregates models of one provider into a single key", () => {
  const resolve = makeCacheGroupResolver("provider");
  const groups = toCacheGroupRows(buildCacheGroups(rows, resolve));
  const acme = groups.find((g) => g.key === "acme");
  assert.ok(acme);
  assert.equal(acme.inputTokens, 100 + 50 + 40);
  assert.equal(acme.cacheReadTokens, 300 + 50 + 10);
  assert.equal(acme.messageCount, 10 + 5 + 4);
  assert.ok(groups.some((g) => g.key === "globex"));
});

test("model grouping keys are provider/model and stay distinct", () => {
  const resolve = makeCacheGroupResolver("model");
  const groups = toCacheGroupRows(buildCacheGroups(rows, resolve));
  assert.deepEqual(
    new Set(groups.map((g) => g.key)),
    new Set(["acme/acme-1", "acme/acme-2", "globex/globex-1"]),
  );
});

test("family grouping uses the established familyKey for every row", () => {
  const resolve = makeCacheGroupResolver("family");
  const groups = toCacheGroupRows(buildCacheGroups(rows, resolve));
  const expectedKeys = new Set(rows.map((r) => familyKey(r.provider_id, r.model_id)));
  assert.deepEqual(new Set(groups.map((g) => g.key)), expectedKeys);
  for (const group of groups) assert.equal(group.label, group.key);
});

test("trend is sparse: a group without usage on a day has no point that day", () => {
  const resolve = makeCacheGroupResolver("model");
  const trend = buildCacheTrend(rows, resolve, {
    selectedKeys: ["acme/acme-2"],
  });
  assert.deepEqual(
    trend.filter((p) => p.key === "acme/acme-2").map((p) => p.day),
    ["2026-08-17"],
  );
  // ...while the total still covers both days.
  assert.deepEqual(
    trend.filter((p) => p.key === CACHE_TOTAL_KEY).map((p) => p.day),
    ["2026-08-17", "2026-08-18"],
  );
});

function manyGroupRows(count: number): CacheTrendInputRow[] {
  const out: CacheTrendInputRow[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      day: "2026-08-17",
      provider_id: "acme",
      model_id: `m-${String(i).padStart(2, "0")}`,
      messageCount: 1,
      // Volume strictly decreasing with i so the top-K order is deterministic.
      inputTokens: (count - i) * 100,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
  }
  return out;
}

const nonTotalKeys = (points: ReturnType<typeof buildCacheTrend>) =>
  [...new Set(points.map((p) => p.key).filter((k) => k !== CACHE_TOTAL_KEY))];

test("default trend response is bounded to the top 5 groups by volume + total", () => {
  const resolve = makeCacheGroupResolver("model");
  const trend = buildCacheTrend(manyGroupRows(25), resolve);
  assert.deepEqual(new Set(nonTotalKeys(trend)), new Set([
    "acme/m-00",
    "acme/m-01",
    "acme/m-02",
    "acme/m-03",
    "acme/m-04",
  ]));
  // The cap constant and the default really are what the comment promises.
  assert.equal(CACHE_TREND_DEFAULT_SERIES, 5);
  assert.equal(nonTotalKeys(trend).length, CACHE_TREND_DEFAULT_SERIES);
});

test("explicit select-all is capped at the max series by volume", () => {
  const resolve = makeCacheGroupResolver("model");
  const allKeys = manyGroupRows(25).map((r) => `${r.provider_id}/${r.model_id}`);
  const trend = buildCacheTrend(manyGroupRows(25), resolve, {
    selectedKeys: allKeys,
  });
  const keys = nonTotalKeys(trend);
  assert.equal(keys.length, CACHE_TREND_MAX_SERIES);
  assert.equal(CACHE_TREND_MAX_SERIES, 20);
  assert.ok(keys.includes("acme/m-00") && keys.includes("acme/m-19"));
  assert.ok(!keys.includes("acme/m-20"), "lowest-volume groups are capped out");
});

test("bounding counts distinct groups across multiple days (regression)", () => {
  const resolve = makeCacheGroupResolver("model");
  const multiDay: CacheTrendInputRow[] = [];
  for (let i = 0; i < 25; i++) {
    for (const day of ["2026-08-17", "2026-08-18", "2026-08-19"]) {
      multiDay.push({
        day,
        provider_id: "acme",
        model_id: `m-${String(i).padStart(2, "0")}`,
        messageCount: 1,
        inputTokens: (25 - i) * 100,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      });
    }
  }
  const keyOf = (i: number) => `acme/m-${String(i).padStart(2, "0")}`;

  const defaulted = buildCacheTrend(multiDay, resolve);
  assert.deepEqual(
    new Set(nonTotalKeys(defaulted)),
    new Set([0, 1, 2, 3, 4].map(keyOf)),
    "default top-5 must be five DISTINCT groups, not one group five times",
  );

  const selectAll = buildCacheTrend(multiDay, resolve, {
    selectedKeys: manyGroupRows(25).map((r) => `${r.provider_id}/${r.model_id}`),
  });
  assert.equal(nonTotalKeys(selectAll).length, CACHE_TREND_MAX_SERIES);
  assert.ok(nonTotalKeys(selectAll).includes(keyOf(19)));
  assert.ok(!nonTotalKeys(selectAll).includes(keyOf(20)));
});

test("explicit selection, empty selection, unknown keys, and limit are honored", () => {
  const resolve = makeCacheGroupResolver("model");
  const many = manyGroupRows(25);

  const subset = buildCacheTrend(many, resolve, {
    selectedKeys: ["acme/m-24", "acme/m-23", "nope/none"],
  });
  assert.deepEqual(new Set(nonTotalKeys(subset)), new Set(["acme/m-24", "acme/m-23"]));

  const none = buildCacheTrend(many, resolve, { selectedKeys: [] });
  assert.deepEqual(nonTotalKeys(none), []);
  assert.ok(none.some((p) => p.key === CACHE_TOTAL_KEY));

  const limited = buildCacheTrend(many, resolve, { limit: 2 });
  assert.equal(nonTotalKeys(limited).length, 2);

  const limitClamped = buildCacheTrend(many, resolve, { limit: 999 });
  assert.equal(nonTotalKeys(limitClamped).length, CACHE_TREND_MAX_SERIES);
});
