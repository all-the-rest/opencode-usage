/**
 * Typed fetch layer for the opencode-usage Hono API.
 *
 * Base URL is "" so requests resolve same-origin (Vite dev proxy maps /api to
 * localhost:3712, and `pnpm start` serves the API + static dist/ together).
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  CacheAnalysis,
  CacheGroupBy,
  CacheGroupRow,
  CacheTrendPoint,
  DayDetail,
  Granularity,
  GroupBy,
  HeatmapCell,
  MetaInfo,
  ModelBreakdownRow,
  ProjectRow,
  RangeDetail,
  SessionRow,
  Summary,
  TimeseriesResponse,
} from "./types";

const BASE_URL = "";

async function request<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, { signal });
  if (!res.ok) {
    throw new Error(`Request failed (${res.status} ${res.statusText})`);
  }
  return (await res.json()) as T;
}

// --- Endpoint functions for every contract type in ./types.ts ---

/** Optionale Filter-Optionen (globaler Projekt-Filter). */
export interface FetchOpts {
  /** Basename eines Projekt-Verzeichnisses (serverseitiger Filter). */
  project?: string;
  /** Optionaler Datumsbereich YYYY-MM-DD in Lokalzeit (für Summary-KPIs). */
  from?: string;
  to?: string;
}

function appendRange(path: string, opts: FetchOpts | undefined): string {
  if (!opts?.from || !opts?.to) return path;
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}from=${encodeURIComponent(opts.from)}&to=${encodeURIComponent(opts.to)}`;
}

function withProject(
  path: string,
  opts: FetchOpts | undefined,
): string {
  if (!opts?.project) return path;
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}project=${encodeURIComponent(opts.project)}`;
}

export function getSummary(
  signal?: AbortSignal,
  opts?: FetchOpts,
): Promise<Summary> {
  return request<Summary>(
    appendRange(withProject("/api/stats/summary", opts), opts),
    signal,
  );
}

export function getTimeseries(
  granularity: Granularity,
  groupBy: GroupBy,
  signal?: AbortSignal,
  opts?: FetchOpts,
): Promise<TimeseriesResponse> {
  const params = new URLSearchParams({ granularity, groupBy });
  return request<TimeseriesResponse>(
    appendRange(withProject(`/api/stats/timeseries?${params}`, opts), opts),
    signal,
  );
}

export function getModelBreakdown(
  signal?: AbortSignal,
  opts?: FetchOpts,
): Promise<ModelBreakdownRow[]> {
  return request<ModelBreakdownRow[]>(
    appendRange(withProject("/api/stats/models", opts), opts),
    signal,
  );
}

export function getProjects(
  signal?: AbortSignal,
  opts?: FetchOpts,
): Promise<ProjectRow[]> {
  return request<ProjectRow[]>(
    appendRange(withProject("/api/stats/projects", opts), opts),
    signal,
  );
}

export type SessionSort =
  | "recent"
  | "created"
  | "tokens"
  | "msgCount"
  | "cacheHitRatio"
  | "title"
  | "directory";

export interface SessionQuery {
  limit?: number;
  offset?: number;
  sort?: SessionSort;
  dir?: "asc" | "desc";
  project?: string;
  /** Optional date window (YYYY-MM-DD, local) for the global period filter. */
  from?: string;
  to?: string;
}

export function getSessions(
  query: SessionQuery = {},
  signal?: AbortSignal,
): Promise<SessionRow[]> {
  const params = new URLSearchParams();
  if (query.limit != null) params.set("limit", String(query.limit));
  if (query.offset != null) params.set("offset", String(query.offset));
  if (query.sort != null) params.set("sort", query.sort);
  if (query.dir != null) params.set("dir", query.dir);
  if (query.project) params.set("project", query.project);
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  const qs = params.toString();
  return request<SessionRow[]>(`/api/stats/sessions${qs ? `?${qs}` : ""}`, signal);
}

export function getCacheAnalysis(
  minMessages = 20,
  signal?: AbortSignal,
  opts?: FetchOpts,
): Promise<CacheAnalysis> {
  const params = new URLSearchParams();
  params.set("minMessages", String(minMessages));
  return request<CacheAnalysis>(
    appendRange(withProject(`/api/stats/cache-analysis?${params}`, opts), opts),
    signal,
  );
}

export function getCacheGroups(
  groupBy: CacheGroupBy,
  signal?: AbortSignal,
  opts?: FetchOpts,
): Promise<CacheGroupRow[]> {
  const params = new URLSearchParams({ groupBy });
  return request<CacheGroupRow[]>(
    appendRange(withProject(`/api/stats/cache-groups?${params}`, opts), opts),
    signal,
  );
}

export interface CacheTrendOpts extends FetchOpts {
  /**
   * Explicit series keys to return. Omitted/null = server default (top 5 by
   * volume + total). An empty array is an explicit "none" (sent as
   * `series=`), so only the total series returns. The server caps explicit
   * selections at CACHE_TREND_MAX_SERIES by volume.
   */
  series?: readonly string[] | null;
}

export function getCacheTrend(
  groupBy: CacheGroupBy,
  signal?: AbortSignal,
  opts?: CacheTrendOpts,
): Promise<CacheTrendPoint[]> {
  const params = new URLSearchParams({ groupBy });
  if (opts?.series != null) {
    if (opts.series.length === 0) params.set("series", "");
    else for (const key of opts.series) params.append("series", key);
  }
  return request<CacheTrendPoint[]>(
    appendRange(withProject(`/api/stats/cache-trend?${params}`, opts), opts),
    signal,
  );
}

/** Period detail for a date range (global drill-down into week/month/day). */
export function getRange(
  from: string,
  to: string,
  signal?: AbortSignal,
  opts?: FetchOpts,
): Promise<RangeDetail> {
  const params = new URLSearchParams({ from, to });
  return request<RangeDetail>(
    appendRange(withProject(`/api/stats/range?${params}`, opts), opts),
    signal,
  );
}

export function getHeatmap(
  signal?: AbortSignal,
  opts?: FetchOpts,
): Promise<HeatmapCell[]> {
  return request<HeatmapCell[]>(
    appendRange(withProject("/api/stats/heatmap", opts), opts),
    signal,
  );
}

export function getMeta(signal?: AbortSignal): Promise<MetaInfo> {
  return request<MetaInfo>("/api/stats/meta", signal);
}

// --- Globales Drill-Down ---

export interface DirectoryRow {
  directory: string;
  basename: string;
  msgCount: number;
}

/** Verzeichnis-Liste für die globale Projekt-Filterleiste. */
export function getDirectories(signal?: AbortSignal): Promise<DirectoryRow[]> {
  return request<DirectoryRow[]>("/api/stats/directories", signal);
}

/** Tages-Detail für ?day=YYYY-MM-DD. */
export function getDayDetail(
  date: string,
  signal?: AbortSignal,
  opts?: FetchOpts,
): Promise<DayDetail> {
  return request<DayDetail>(
    withProject(`/api/stats/day/${encodeURIComponent(date)}`, opts),
    signal,
  );
}

// --- React hooks ---

export interface ApiState<T> {
  data: T | null;
  loading: boolean;
  error: Error | null;
  refetch: () => void;
}

/**
 * Fetch `fetcher` on mount and expose loading/error state plus a `refetch`.
 * The in-flight request is aborted on unmount / refetch to avoid races.
 */
export function useApi<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
): ApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [nonce, setNonce] = useState(0);

  const fetcherRef = useRef(fetcher);

  // Commit-phase update, declared BEFORE the fetch effect below so it runs
  // first on every commit: `refetch()` (and the fetch effect itself) always
  // invokes the fetcher from the latest COMMITTED render. A render-phase
  // `fetcherRef.current = fetcher` write would leak fetchers from discarded
  // concurrent renders and can lag a commit behind under StrictMode.
  useLayoutEffect(() => {
    fetcherRef.current = fetcher;
  });

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetcherRef
      .current(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setData(result);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err : new Error(String(err)));
        setLoading(false);
      });
    return () => controller.abort();
  }, [nonce]);

  const refetch = () => setNonce((n) => n + 1);

  return { data, loading, error, refetch };
}

/**
 * Like `useApi`, but also re-runs the fetcher on a fixed interval (default 60s)
 * in addition to the immediate fetch on mount.
 */
export function usePoll<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  intervalMs = 60_000,
): ApiState<T> {
  const api = useApi(fetcher);
  const refetchRef = useRef(api.refetch);

  // Commit-phase update (before the interval effect): the interval always
  // triggers the refetch from the latest committed render.
  useEffect(() => {
    refetchRef.current = api.refetch;
  });

  useEffect(() => {
    const id = setInterval(() => refetchRef.current(), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);

  return api;
}
