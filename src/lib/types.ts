/**
 * Shared API contract between Hono server and React frontend.
 * The analysis DB (data/stats.db) is built by scripts/extract.ts.
 */

export interface Summary {
  totalTokens: number; // = inputTokens + outputTokens + reasoningTokens (cache separat gezählt)
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  sessionCount: number;
  messageCount: number;
  avgCacheHitRatio: number; // weighted: sum(cache_read)/sum(input+cache_read+cache_write)
  firstMessageAt: number | null; // epoch ms
  lastMessageAt: number | null; // epoch ms
}

export interface TimeseriesPoint {
  day: string; // YYYY-MM-DD
  key: string; // group value: providerID, family, or "total"
  msgCount: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface ModelBreakdownRow {
  providerId: string;
  providerName: string;
  modelId: string;
  modelName: string;
  family: string | null;
  contextWindow: number | null;
  msgCount: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheHitRatio: number;
}

export interface ProjectRow {
  projectId: string;
  directory: string;
  name: string | null;
  sessionCount: number;
  msgCount: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  lastActivityAt: number;
}

export interface SessionRow {
  sessionId: string;
  projectId: string;
  directory: string;
  title: string | null;
  modelId: string | null;
  agent: string | null;
  msgCount: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheHitRatio: number;
  timeCreated: number;
  timeUpdated: number;
}

// sessions?sort=tokens sortiert nach input+output+reasoning (ohne cache).

export interface CacheAnalysisPoint {
  sessionId: string;
  title: string | null;
  msgCount: number;
  cacheHitRatio: number;
  totalTokens: number;
}

export interface CacheAnalysis {
  points: CacheAnalysisPoint[];
  pearsonCorrelation: number | null; // msgCount vs cacheHitRatio
  linearFit: { slope: number; intercept: number } | null;
  bucketAverages: Array<{
    bucket: string; // "1-5", "6-10", "11-25", "26-50", "51-100", "101+"
    count: number; // sessions in bucket
    avgCacheHitRatio: number;
  }>;
}

export type CacheGroupBy = "model" | "provider" | "family";

/**
 * Sentinel key of the overall ("total") series in cache-trend points. It is
 * the only non-group key a trend response contains; the client translates it
 * (i18n `cacheTrendTotal`) instead of displaying a server-provided label, so
 * the server never hardcodes a localized word. A real group key can never
 * collide: model keys contain "/", provider/family keys are catalog ids.
 */
export const CACHE_TOTAL_KEY = "__total" as const;
/** Default number of non-total series /api/stats/cache-trend returns. */
export const CACHE_TREND_DEFAULT_SERIES = 5;
/** Hard cap: at most this many non-total series are charted/returned. */
export const CACHE_TREND_MAX_SERIES = 20;
export interface CacheGroupRow {
  key: string;
  label: string;
  messageCount: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheHitRatio: number;
}
export interface CacheTrendPoint {
  key: string; // CACHE_TOTAL_KEY for the overall series; otherwise grouping key
  label: string; // for CACHE_TOTAL_KEY this is the sentinel itself (client translates)
  day: string;
  messageCount: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheHitRatio: number;
}

export interface HeatmapCell {
  day: string; // YYYY-MM-DD
  hour: number; // 0-23
  msgCount: number;
}

export interface MetaInfo {
  lastSync: number | null; // epoch ms of last extractor sync
  sourceDb: string;
  messageCount: number;
  /**
   * Welche Model-Quelle der Server aktuell benutzt — wichtig zur Diagnose
   * von Namens-/Family-Fehlern: „snapshot" heißt, der Live-Abruf von
   * models.dev ist (noch) nicht durchgelaufen, und die Metadaten können bis
   * zu 24 h alt sein. Zusätzlicher Hinweis: models.dev/frühere Position.
   */
  modelCatalog: {
    source: "live" | "snapshot";
    providers: number;
    fetchedAt: number | null; // epoch ms, null solange nie live geholt
    error: string | null; // letzter Fehlergrund, wenn "snapshot"
  };
}

export type Granularity = "day" | "week" | "month" | "all";
export type GroupBy =
  | "provider"
  | "family"
  | "manufacturer"
  | "model"
  | "total";

// ---------------------------------------------------------------------------
// Global drill-down contract (todo 24):
// ALLE /api/stats/* Endpunkte akzeptieren optional ?dir=<basename> und
// filtern dann auf dieses Projekt-Verzeichnis. Ohne Parameter = global.
// ---------------------------------------------------------------------------

/** Tages-Detail für ?day=YYYY-MM-DD (Endpoint: GET /api/stats/day/:date). */
export interface DayDetail {
  date: string; // YYYY-MM-DD
  msgCount: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  sessionCount: number;
  byHour: Array<{ hour: number; msgCount: number }>;
  byModel: Array<{
    providerId: string;
    modelId: string;
    msgCount: number;
    totalTokens: number;
  }>;
  byProject: Array<{
    directory: string;
    msgCount: number;
    totalTokens: number;
  }>;
  sessions: SessionRow[]; // an diesem Tag aktualisierte Sessions
}

/**
 * Period detail for a date range (Endpoint: GET /api/stats/range?from=&to=).
 * Generalizes DayDetail to week/month ranges: `byHour` is only populated for
 * single-day ranges; `byDay` holds the per-day breakdown for multi-day ranges.
 */
export interface RangeDetail {
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD
  msgCount: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  sessionCount: number;
  byHour: Array<{ hour: number; msgCount: number }>;
  byDay: Array<{ day: string; msgCount: number }>;
  byModel: Array<{
    providerId: string;
    modelId: string;
    msgCount: number;
    totalTokens: number;
  }>;
  byProject: Array<{
    directory: string;
    msgCount: number;
    totalTokens: number;
  }>;
  sessions: SessionRow[];
}

export interface TimeseriesResponse {
  points: TimeseriesPoint[];
}
