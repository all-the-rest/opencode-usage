/**
 * Pure cache-group / cache-trend aggregation over daily_agg rows.
 *
 * Extracted from server/index.ts so the endpoint contract (group keys shared
 * by /cache-groups and /cache-trend, the CACHE_TOTAL_KEY sentinel, and the
 * bounded trend response) can be tested without a database or a listening
 * server. The handlers pass a resolver that maps (provider_id, model_id) to
 * the grouping key/label for the requested groupBy — cached per request, so
 * each distinct model is resolved once, not once per day row.
 *
 * Trend semantics:
 * - Sparse: a group contributes a point only on days it actually has usage;
 *   gaps are NOT zero-filled (a missing day means "no data", unlike the
 *   dashboard timeseries). The total series has one point per day that has
 *   any usage in the selected window.
 * - Bounded: without explicit keys only the top `limit` groups by volume
 *   (default CACHE_TREND_DEFAULT_SERIES) plus the per-day total are returned.
 *   With explicit keys (including an empty selection) only those groups are
 *   returned, capped at CACHE_TREND_MAX_SERIES by volume — selecting "all"
 *   in the UI therefore never returns thousands of series. Volume is
 *   input + cacheRead + cacheWrite, the same denominator as the hit ratio.
 */
import { cacheHitRatio, num } from "./db";
import { familyKey, resolveModelMeta } from "./metadata";
import {
  CACHE_TOTAL_KEY,
  CACHE_TREND_DEFAULT_SERIES,
  CACHE_TREND_MAX_SERIES,
  type CacheGroupBy,
  type CacheGroupRow,
  type CacheTrendPoint,
} from "../src/lib/types";

export interface CacheAggInputRow {
  provider_id: string;
  model_id: string;
  messageCount: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface CacheTrendInputRow extends CacheAggInputRow {
  day: string;
}

export interface CacheGroupKeyLabel {
  key: string;
  label: string;
}

/** Maps a provider/model pair to its cache grouping key + display label. */
export type CacheGroupResolver = (
  providerId: string,
  modelId: string,
) => CacheGroupKeyLabel;

interface Sums {
  messageCount: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

function emptySums(): Sums {
  return { messageCount: 0, inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
}

function addSums(into: Sums, row: CacheAggInputRow): void {
  into.messageCount += num(row.messageCount);
  into.inputTokens += num(row.inputTokens);
  into.cacheReadTokens += num(row.cacheReadTokens);
  into.cacheWriteTokens += num(row.cacheWriteTokens);
}

function volumeOf(s: Sums): number {
  return s.inputTokens + s.cacheReadTokens + s.cacheWriteTokens;
}

function withRatio<T extends Sums>(s: T): T & { cacheHitRatio: number } {
  return {
    ...s,
    cacheHitRatio: cacheHitRatio(s.inputTokens, s.cacheReadTokens, s.cacheWriteTokens),
  };
}

/** Aggregate sums per cache group (the /cache-groups payload, unranked groups). */
export function buildCacheGroups(
  rows: readonly CacheAggInputRow[],
  resolve: CacheGroupResolver,
): Array<{ key: string; label: string } & Sums> {
  const grouped = new Map<string, { key: string; label: string } & Sums>();
  for (const row of rows) {
    const { key, label } = resolve(row.provider_id, row.model_id);
    const item = grouped.get(key) ?? { key, label, ...emptySums() };
    addSums(item, row);
    grouped.set(key, item);
  }
  return [...grouped.values()];
}

/** Rank groups by cache volume (desc), breaking ties by key for determinism. */
export function rankCacheGroupsByVolume(
  groups: readonly { key: string }[],
  volumeByKey: ReadonlyMap<string, number>,
): string[] {
  return [...groups]
    .map((g) => g.key)
    .sort((a, b) => {
      const diff = (volumeByKey.get(b) ?? 0) - (volumeByKey.get(a) ?? 0);
      return diff !== 0 ? diff : a.localeCompare(b);
    });
}

export interface CacheTrendOptions {
  /**
   * Explicit group keys to include (null/undefined = default top-K).
   * An empty array is an explicit "none" selection: only the total returns.
   */
  selectedKeys?: readonly string[] | null;
  /** Top-K for the default (no explicit selection) response; clamped to the cap. */
  limit?: number;
}

export function buildCacheTrend(
  rows: readonly CacheTrendInputRow[],
  resolve: CacheGroupResolver,
  opts: CacheTrendOptions = {},
): CacheTrendPoint[] {
  const perDayGroup = new Map<string, { day: string; key: string; label: string } & Sums>();
  const perDayTotal = new Map<string, { day: string } & Sums>();
  const volumeByKey = new Map<string, number>();

  for (const row of rows) {
    const { key, label } = resolve(row.provider_id, row.model_id);
    const dayKey = `${row.day}\u0000${key}`;
    const item = perDayGroup.get(dayKey) ?? { day: row.day, key, label, ...emptySums() };
    addSums(item, row);
    perDayGroup.set(dayKey, item);
    volumeByKey.set(key, (volumeByKey.get(key) ?? 0) + volumeOf({
      inputTokens: num(row.inputTokens),
      cacheReadTokens: num(row.cacheReadTokens),
      cacheWriteTokens: num(row.cacheWriteTokens),
      messageCount: 0,
    }));
    const total = perDayTotal.get(row.day) ?? { day: row.day, ...emptySums() };
    addSums(total, row);
    perDayTotal.set(row.day, total);
  }

  const rankedAll = rankCacheGroupsByVolume(
    [...new Set([...perDayGroup.values()].map((g) => g.key))].map((key) => ({ key })),
    volumeByKey,
  );

  let allowed: Set<string>;
  if (opts.selectedKeys != null) {
    const wanted = new Set(opts.selectedKeys.filter((k) => k.length > 0));
    allowed = new Set(
      rankedAll.filter((k) => wanted.has(k)).slice(0, CACHE_TREND_MAX_SERIES),
    );
  } else {
    const requested =
      opts.limit != null && Number.isFinite(opts.limit)
        ? Math.floor(opts.limit)
        : CACHE_TREND_DEFAULT_SERIES;
    const limit = Math.min(CACHE_TREND_MAX_SERIES, Math.max(0, requested));
    allowed = new Set(rankedAll.slice(0, limit));
  }

  const points: CacheTrendPoint[] = [];
  for (const { day, ...sums } of perDayTotal.values()) {
    points.push({ day, key: CACHE_TOTAL_KEY, label: CACHE_TOTAL_KEY, ...withRatio(sums) });
  }
  for (const item of perDayGroup.values()) {
    if (!allowed.has(item.key)) continue;
    const { day, key, label, ...sums } = item;
    points.push({ day, key, label, ...withRatio(sums) });
  }
  points.sort((a, b) =>
    a.day === b.day ? a.key.localeCompare(b.key) : a.day.localeCompare(b.day),
  );
  return points;
}

export function isValidCacheGroupBy(v: string | undefined): v is CacheGroupBy {
  return v === "model" || v === "provider" || v === "family";
}

/**
 * The one cache group resolver shared by /cache-groups and /cache-trend, so a
 * group key is identical across both endpoints:
 *   model    -> "providerId/modelId", label "Provider / Model"
 *   provider -> providerId,           label provider display name
 *   family   -> familyKey(...) (the established timeseries family grouping),
 *               label = that family key
 * Metadata is cached per resolver instance (per request): a model appearing
 * on many days is resolved once, not once per day row. No cross-request
 * cache — stats.db changes under the watcher, so per-request is the safe bound.
 */
export function makeCacheGroupResolver(groupBy: CacheGroupBy): CacheGroupResolver {
  const metaCache = new Map<string, ReturnType<typeof resolveModelMeta>>();
  const groupCache = new Map<string, CacheGroupKeyLabel>();
  return (providerId, modelId) => {
    const cacheKey = `${providerId}\u0000${modelId}`;
    const hit = groupCache.get(cacheKey);
    if (hit) return hit;
    let meta = metaCache.get(cacheKey);
    if (!meta) {
      meta = resolveModelMeta(providerId, modelId);
      metaCache.set(cacheKey, meta);
    }
    const family = groupBy === "family" ? familyKey(providerId, modelId) : null;
    const result: CacheGroupKeyLabel =
      groupBy === "model"
        ? {
            key: `${providerId}/${modelId}`,
            label: `${meta.providerName} / ${meta.modelName}`,
          }
        : groupBy === "provider"
          ? { key: providerId, label: meta.providerName }
          : { key: family!, label: family! };
    groupCache.set(cacheKey, result);
    return result;
  };
}

/** Convenience mapper so handlers/tests can assert group rows share trend keys. */
export function toCacheGroupRows(
  groups: readonly ({ key: string; label: string } & Sums)[],
): CacheGroupRow[] {
  return groups.map((g) => ({ ...g, ...withRatio(g) }));
}
