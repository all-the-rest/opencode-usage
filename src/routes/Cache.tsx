import { useEffect, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent } from "react";
import { useSearchParams } from "react-router";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { getCacheGroups, getCacheTrend, usePoll } from "../lib/api";
import type { CacheGroupBy, CacheGroupRow, CacheTrendPoint } from "../lib/types";
import {
  CACHE_TOTAL_KEY,
  CACHE_TREND_DEFAULT_SERIES,
  CACHE_TREND_MAX_SERIES,
} from "../lib/types";
import { formatInt, formatTokens } from "../lib/format";
import { t, useLang } from "../lib/i18n";
import { ChartCard } from "../components/ChartCard";
import { AsyncState, EmptyState } from "../components/Async";
import {
  isDateString,
  periodRangeFromParams,
  readPeriodParam,
  writePeriodParam,
  writePeriodRange,
} from "../lib/period";

const groupings: CacheGroupBy[] = ["model", "provider", "family"];
const CACHE_SERIES_PARAM = "cacheSeries";
type SortKey =
  | "label"
  | "cacheHitRatio"
  | "messageCount"
  | "inputTokens"
  | "cacheReadTokens"
  | "cacheWriteTokens";
type SortDirection = "asc" | "desc";

const sortKeys: SortKey[] = [
  "label",
  "cacheHitRatio",
  "messageCount",
  "inputTokens",
  "cacheReadTokens",
  "cacheWriteTokens",
];

function volumeOf(row: CacheGroupRow): number {
  return row.inputTokens + row.cacheReadTokens + row.cacheWriteTokens;
}

// --- Series styling: color + dash pattern (never color alone) ---
// Charted series (max CACHE_TREND_MAX_SERIES) get combinations by index, so
// the first 24 charted series are pairwise distinct in color AND dash.
const LINE_COLORS = [
  "var(--color-primary)",
  "var(--color-secondary)",
  "var(--color-accent)",
  "var(--color-info)",
  "var(--color-warning)",
  "var(--color-success)",
];
const LINE_DASHES = ["", "5 3", "2 2", "7 3 2 3"];

/** Total series style (first lineKey). */
function totalLineStyle(): { color: string; dash: string } {
  return { color: LINE_COLORS[0]!, dash: "1 2" };
}

/** Style for the n-th non-total charted series (0-based). */
function seriesStyleForIndex(index: number): { color: string; dash: string } {
  return {
    color: LINE_COLORS[index % LINE_COLORS.length]!,
    dash: LINE_DASHES[Math.floor(index / LINE_COLORS.length) % LINE_DASHES.length]!,
  };
}

/** Fallback style for table rows that are not charted (hash of the key). */
function lineStyleIndex(key: string): number {
  let hash = 0;
  for (const character of key) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  return hash % 24;
}

function hashLineStyle(key: string): { color: string; dash: string } {
  return seriesStyleForIndex(lineStyleIndex(key));
}

/** Give simultaneously charted groups distinct, deterministic styles. */
function uniqueLineStyles(keys: readonly string[]) {
  const styles = new Map<string, { color: string; dash: string }>();
  const used = new Set<number>();
  for (const key of [...new Set(keys)].sort()) {
    const preferred = lineStyleIndex(key);
    let slot = preferred;
    while (used.has(slot)) slot = (slot + 1) % 24;
    used.add(slot);
    styles.set(key, seriesStyleForIndex(slot));
  }
  return styles;
}

export default function Cache() {
  const [params, setParams] = useSearchParams();
  const groupBy = groupings.includes(params.get("cacheBy") as CacheGroupBy)
    ? (params.get("cacheBy") as CacheGroupBy)
    : "model";
  const project = params.get("project") ?? "";
  const range = periodRangeFromParams(params);

  // Deliberately NO key remount on groupBy/project/range change: the controls
  // (grouping buttons, date inputs, checkboxes) stay mounted so they keep
  // focus when they themselves change the URL. Data refetching is handled
  // inside CacheView/TrendChart via refetch-on-signature effects.
  return (
    <CacheView
      params={params}
      setParams={setParams}
      groupBy={groupBy}
      project={project}
      from={range?.from}
      to={range?.to}
    />
  );
}

function CacheView({
  params,
  setParams,
  groupBy,
  project,
  from,
  to,
}: {
  params: URLSearchParams;
  setParams: ReturnType<typeof useSearchParams>[1];
  groupBy: CacheGroupBy;
  project: string;
  from?: string;
  to?: string;
}) {
  const lang = useLang();
  const opts = { project: project || undefined, from, to };
  const groups = usePoll((signal) => getCacheGroups(groupBy, signal, opts));
  const selectionReady = groups.data != null && !groups.loading;

  // Refetch groups when the request inputs change (instead of remounting the
  // whole view, which would drop focus from the control that caused it).
  const groupsSig = `${groupBy}|${project}|${from ?? ""}|${to ?? ""}`;
  const refetchGroupsRef = useRef(groups.refetch);
  // Commit-phase update before the signature effect below (same latest-
  // committed-render guarantee as useApi's fetcher ref).
  useEffect(() => {
    refetchGroupsRef.current = groups.refetch;
  });
  const prevGroupsSigRef = useRef(groupsSig);
  useEffect(() => {
    if (prevGroupsSigRef.current !== groupsSig) {
      prevGroupsSigRef.current = groupsSig;
      refetchGroupsRef.current();
    }
  }, [groupsSig]);

  const sortBy = sortKeys.includes(params.get("cacheSort") as SortKey)
    ? (params.get("cacheSort") as SortKey)
    : "cacheHitRatio";
  const sortDirection: SortDirection =
    params.get("cacheDir") === "asc" ? "asc" : "desc";
  const rows = [...(groups.data ?? [])].sort((a, b) => {
    const left = a[sortBy];
    const right = b[sortBy];
    const comparison =
      typeof left === "string" && typeof right === "string"
        ? left.localeCompare(right, lang === "de" ? "de-DE" : "en-US")
        : Number(left) - Number(right);
    return sortDirection === "asc" ? comparison : -comparison;
  });
  const defaultKeys = [...(groups.data ?? [])]
    .sort((a, b) => volumeOf(b) - volumeOf(a))
    .slice(0, CACHE_TREND_DEFAULT_SERIES)
    .map((row) => row.key);
  const availableKeys = new Set((groups.data ?? []).map((row) => row.key));
  const hasSelection = params.has(CACHE_SERIES_PARAM);
  const selectedKeys = new Set(
    hasSelection
      ? params
          .getAll(CACHE_SERIES_PARAM)
          .filter((key) => key.length > 0 && availableKeys.has(key))
      : defaultKeys,
  );
  // Charted series: the selected groups, highest volume first, capped. Table
  // checkboxes and the URL keep the FULL selection; only the chart (and the
  // trend request once groups are known) is capped, with an explanatory note.
  const chartedRows = [...(groups.data ?? [])]
    .filter((row) => selectedKeys.has(row.key))
    .sort((a, b) => volumeOf(b) - volumeOf(a))
    .slice(0, CACHE_TREND_MAX_SERIES);
  const chartStyles = uniqueLineStyles(chartedRows.map((row) => row.key));
  const rawSeriesKeys = params
    .getAll(CACHE_SERIES_PARAM)
    .filter((key) => key.length > 0);
  // No explicit URL selection -> server default (top 5 + total). An explicit
  // selection is sent as `series` keys (empty = none); the server also caps.
  const trendSeries: readonly string[] | null = !hasSelection
    ? null
    : groups.data
      ? chartedRows.map((row) => row.key)
      : rawSeriesKeys;
  // (TrendChart refetches on its own signature change — no remount here.)

  function setSort(nextSort: SortKey) {
    const next = new URLSearchParams(params);
    if (sortBy === nextSort) {
      next.set("cacheDir", sortDirection === "asc" ? "desc" : "asc");
    } else {
      next.set("cacheSort", nextSort);
      next.set("cacheDir", nextSort === "label" ? "asc" : "desc");
    }
    setParams(next);
  }

  function writeSelectedKeys(keys: string[]) {
    const next = new URLSearchParams(params);
    next.delete(CACHE_SERIES_PARAM);
    if (keys.length === 0) next.set(CACHE_SERIES_PARAM, "");
    else keys.forEach((key) => next.append(CACHE_SERIES_PARAM, key));
    setParams(next);
  }

  function toggleSelectedKey(key: string) {
    const next = new Set(selectedKeys);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    writeSelectedKeys([...next]);
  }

  function selectAll() {
    writeSelectedKeys((groups.data ?? []).map((row) => row.key));
  }

  function selectNone() {
    writeSelectedKeys([]);
  }

  function applyDateRange(rangeFrom: string, rangeTo: string) {
    const current = readPeriodParam(params);
    if (
      rangeFrom === rangeTo &&
      current?.unit === "day" &&
      current.start === rangeFrom
    ) {
      // Clicking/selecting the already-active single day clears the filter.
      setParams(writePeriodParam(params, null));
      return;
    }
    setParams(writePeriodRange(params, rangeFrom, rangeTo));
  }

  function clearDateRange() {
    setParams(writePeriodParam(params, null));
  }

  function sortHeader(label: string, key: SortKey, headerClass?: string) {
    const active = sortBy === key;
    const ariaSort = active
      ? sortDirection === "asc"
        ? "ascending"
        : "descending"
      : "none";
    const accessibleName = active
      ? `${label} (${sortDirection === "asc" ? t("cacheSortedAsc") : t("cacheSortedDesc")})`
      : label;
    return (
      <th scope="col" aria-sort={ariaSort} className={[headerClass, key === "label" ? undefined : "text-right"].filter(Boolean).join(" ") || undefined}>
        <button
          type="button"
          className="btn btn-ghost btn-xs normal-case"
          aria-label={accessibleName}
          onClick={() => setSort(key)}
        >
          {label}
          {active && <span aria-hidden="true">{sortDirection === "asc" ? " ↑" : " ↓"}</span>}
        </button>
      </th>
    );
  }

  const isCapped =
    groups.data != null && selectedKeys.size > chartedRows.length;

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold">{t("cacheHitRate")}</h1>
      <div role="group" aria-label={t("cacheGroupBy")} className="join">
        {groupings.map((value) => (
          <button key={value} type="button"
            className={`btn btn-sm join-item ${groupBy === value ? "btn-primary text-primary-content" : "btn-ghost text-base-content"}`}
            aria-pressed={groupBy === value}
            onClick={() => {
              const next = new URLSearchParams(params);
              next.set("cacheBy", value);
              next.delete(CACHE_SERIES_PARAM);
              setParams(next);
            }}>{t(`cacheGroup${value[0]!.toUpperCase()}${value.slice(1)}` as "cacheGroupModel")}</button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={selectAll}
          disabled={!selectionReady}
        >
          {t("cacheSelectAll")}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={selectNone}
          disabled={!selectionReady}
        >
          {t("cacheSelectNone")}
        </button>
        <span className="text-sm text-base-content" aria-live="polite">
          {t("cacheSelectedCount", { count: selectedKeys.size })}
        </span>
        <span id="cache-trend-help" className="text-sm text-base-content">
          {t("cacheTrendHelp")}
        </span>
        <span className="inline-flex items-center gap-1 text-sm">
          <svg aria-hidden="true" width="16" height="8" viewBox="0 0 16 8">
            <line
              x1="0"
              y1="4"
              x2="16"
              y2="4"
              stroke={totalLineStyle().color}
              strokeWidth="2"
              strokeDasharray={totalLineStyle().dash}
            />
          </svg>
          {t("cacheTrendTotal")}
        </span>
      </div>
      {isCapped && (
        <p className="text-sm text-base-content" role="note">
          {t("cacheChartCapNote", {
            shown: chartedRows.length,
            count: selectedKeys.size,
            max: CACHE_TREND_MAX_SERIES,
          })}
        </p>
      )}

      <DateRangeControls
        from={from}
        to={to}
        onApply={applyDateRange}
        onClear={clearDateRange}
      />

      {/* Not remounted on selection/range/group changes: TrendChart refetches
          on its request-signature change, so focus — on the controls, the
          table, or inside the chart itself — is preserved. */}
      <TrendChart
        groupBy={groupBy}
        project={project}
        from={from}
        to={to}
        series={trendSeries}
        chartedRows={chartedRows}
        onSelectDay={(day) => applyDateRange(day, day)}
        onSelectRange={applyDateRange}
      />

      <AsyncState loading={groups.loading} error={groups.error} onRetry={groups.refetch}>
      {/* Intentional horizontal scroll region (esp. mobile): the table keeps a
          stable minimum width and scrolls inside this labelled, focusable
          region instead of widening the page; the select + label columns
          stay sticky so context is never lost while scrolling right. */}
      <div
        className="max-w-full min-w-0 overflow-x-auto"
        role="region"
        aria-label={t("cacheGroupsCaption")}
        tabIndex={0}
      >
        <table className="table table-zebra table-fixed w-full min-w-[42rem]">
          <colgroup>
            <col className="w-20" />
            <col className="w-56" />
            <col /><col /><col /><col /><col />
          </colgroup>
          <caption className="py-2 text-left text-sm font-medium">
            {t("cacheGroupsCaption")}
          </caption>
          <thead><tr>
            <th scope="col" className="sticky left-0 z-20 w-20 bg-base-200 px-2">{t("cacheTrendSelect")}</th>
            {sortHeader(t("cacheGroupLabel"), "label", "sticky left-20 z-20 bg-base-200")}{sortHeader(t("cacheHitRate"), "cacheHitRatio")}
            {sortHeader(t("colMessages"), "messageCount")}{sortHeader(t("tokInput"), "inputTokens")}
            {sortHeader(t("tokCacheRead"), "cacheReadTokens")}{sortHeader(t("cacheWriteTokens"), "cacheWriteTokens")}</tr></thead>
          <tbody>{rows.map((row) => {
            const style = chartStyles.get(row.key) ?? hashLineStyle(row.key);
            return <tr key={row.key}>
            <td className="sticky left-0 z-10 w-20 bg-base-100 px-2">
              <span className="inline-flex min-h-6 min-w-6 items-center gap-2">
                <input
                  type="checkbox"
                  className="checkbox checkbox-primary"
                  checked={selectedKeys.has(row.key)}
                  disabled={!selectionReady}
                  aria-label={t("cacheTrendSelectLabel", { label: row.label })}
                  onChange={() => toggleSelectedKey(row.key)}
                />
                <svg aria-hidden="true" width="18" height="8" viewBox="0 0 18 8">
                  <line
                    x1="0"
                    y1="4"
                    x2="18"
                    y2="4"
                    stroke={style.color}
                    strokeWidth="2"
                    strokeDasharray={style.dash}
                    opacity={selectedKeys.has(row.key) ? 1 : 0.3}
                  />
                </svg>
              </span>
            </td>
            <th scope="row" className="sticky left-20 z-10 bg-base-100">{row.label}</th><td className="text-right">{(row.cacheHitRatio * 100).toLocaleString(lang === "de" ? "de-DE" : "en-US", { maximumFractionDigits: 1 })}%</td>
            <td className="text-right">{formatInt(row.messageCount, lang)}</td>
            <td className="text-right">{formatTokens(row.inputTokens)}</td>
            <td className="text-right">{formatTokens(row.cacheReadTokens)}</td>
            <td className="text-right">{formatTokens(row.cacheWriteTokens)}</td>
          </tr>;
          })}</tbody>
        </table>
        {!groups.data?.length && <EmptyState />}
      </div>
      </AsyncState>
    </div>
  );
}

/**
 * Keyboard/AT-accessible equivalent of dragging a range in the chart:
 * labelled native date inputs + explicit Apply. Draft values are local so
 * editing one bound never writes a half-valid pair to the URL; the pair is
 * committed only when both dates are valid and ascending.
 */
function DateRangeControls({
  from,
  to,
  onApply,
  onClear,
}: {
  from?: string;
  to?: string;
  onApply: (from: string, to: string) => void;
  onClear: () => void;
}) {
  const [draftFrom, setDraftFrom] = useState(from ?? "");
  const [draftTo, setDraftTo] = useState(to ?? "");
  const [dirty, setDirty] = useState(false);

  // Sync drafts from the URL when the range changes externally (chart drag,
  // clear chip, ...) — unless the user is mid-edit.
  useEffect(() => {
    if (!dirty) {
      setDraftFrom(from ?? "");
      setDraftTo(to ?? "");
    }
  }, [from, to, dirty]);

  const valid =
    isDateString(draftFrom) && isDateString(draftTo) && draftTo >= draftFrom;
  const showError = dirty && draftFrom !== "" && draftTo !== "" && !valid;

  function apply(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    setDirty(false);
    onApply(draftFrom, draftTo);
  }

  return (
    <form onSubmit={apply} className="flex flex-wrap items-end gap-2">
      <label className="form-control" htmlFor="cache-from">
        <span className="label-text text-sm opacity-70">{t("cacheRangeFrom")}</span>
        <input
          id="cache-from"
          type="date"
          className="input input-bordered input-sm"
          value={draftFrom}
          aria-invalid={showError}
          aria-describedby={showError ? "cache-range-error" : undefined}
          onChange={(e) => { setDraftFrom(e.target.value); setDirty(true); }}
        />
      </label>
      <label className="form-control" htmlFor="cache-to">
        <span className="label-text text-sm opacity-70">{t("cacheRangeTo")}</span>
        <input
          id="cache-to"
          type="date"
          className="input input-bordered input-sm"
          value={draftTo}
          aria-invalid={showError}
          aria-describedby={showError ? "cache-range-error" : undefined}
          onChange={(e) => { setDraftTo(e.target.value); setDirty(true); }}
        />
      </label>
      <button type="submit" className="btn btn-outline btn-sm" disabled={!valid}>
        {t("cacheRangeApply")}
      </button>
      {(from != null || to != null) && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => { setDirty(false); onClear(); }}
        >
          {t("rangeClear")}
        </button>
      )}
      {showError && (
        <span id="cache-range-error" role="alert" className="text-sm text-error">
          {t("cacheRangeInvalid")}
        </span>
      )}
    </form>
  );
}

function TrendChart({
  groupBy,
  project,
  from,
  to,
  series,
  chartedRows,
  onSelectDay,
  onSelectRange,
}: {
  groupBy: CacheGroupBy;
  project: string;
  from?: string;
  to?: string;
  series: readonly string[] | null;
  chartedRows: CacheGroupRow[];
  onSelectDay: (day: string) => void;
  onSelectRange: (from: string, to: string) => void;
}) {
  const lang = useLang();
  const [hoveredLineKey, setHoveredLineKey] = useState<string | null>(null);
  const [kbIndex, setKbIndex] = useState(0);
  const [kbActive, setKbActive] = useState(false);
  const opts = { project: project || undefined, from, to, series };
  const trend = usePoll((signal) => getCacheTrend(groupBy, signal, opts));

  // Refetch (without remounting) when the request inputs change, so keyboard
  // focus inside the chart survives a commit originating from the chart.
  const trendSig = `${groupBy}|${project}|${from ?? ""}|${to ?? ""}|${
    series === null
      ? "default"
      : series.map((k) => encodeURIComponent(k)).join(",")
  }`;
  const refetchTrendRef = useRef(trend.refetch);
  useEffect(() => {
    refetchTrendRef.current = trend.refetch;
  });
  const prevTrendSigRef = useRef(trendSig);
  useEffect(() => {
    if (prevTrendSigRef.current !== trendSig) {
      prevTrendSigRef.current = trendSig;
      setHoveredLineKey(null);
      refetchTrendRef.current();
    }
  }, [trendSig]);

  const points: CacheTrendPoint[] = trend.data ?? [];
  const labelByKey = new Map(chartedRows.map((row) => [row.key, row.label]));
  const trendKeys = [
    ...new Set(
      points.map((point) => point.key).filter((key) => key !== CACHE_TOTAL_KEY),
    ),
  ];
  const seriesKeys = [
    ...chartedRows.map((row) => row.key).filter((key) => trendKeys.includes(key)),
    ...trendKeys.filter((key) => !labelByKey.has(key)),
  ].slice(0, CACHE_TREND_MAX_SERIES);
  const lineKeys = [
    { key: CACHE_TOTAL_KEY, label: t("cacheTrendTotal") },
    ...seriesKeys.map((key) => ({ key, label: labelByKey.get(key) ?? key })),
  ];
  const chartStyles = uniqueLineStyles(seriesKeys);
  const focusedLineKey =
    hoveredLineKey ?? (seriesKeys.length === 1 ? seriesKeys[0]! : null);
  const visiblePoints = points.filter((point) => point.key === CACHE_TOTAL_KEY || seriesKeys.includes(point.key));
  const trendByDayAndKey = new Map(
    visiblePoints.map((point) => [`${point.day}\u0000${point.key}`, point]),
  );
  const lineIndexByKey = new Map(lineKeys.map((line, index) => [line.key, index]));
  const lineDataByDay = new Map<string, Record<string, string | number>>();
  visiblePoints.forEach((point) => {
    const index = lineIndexByKey.get(point.key);
    if (index == null) return;
    const dataKey = `series${index}`;
    const day = lineDataByDay.get(point.day) ?? { day: point.day };
    day[dataKey] = point.cacheHitRatio;
    lineDataByDay.set(point.day, day);
  });
  const chartData = [...lineDataByDay.values()];
  const dragStartRef = useRef<{ clientX: number } | null>(null);
  const chartWrapRef = useRef<HTMLDivElement>(null);

  const kbDay = kbActive ? chartData[kbIndex]?.day : undefined;
  const kbTotal = typeof kbDay === "string"
    ? trendByDayAndKey.get(`${kbDay}\u0000${CACHE_TOTAL_KEY}`)
    : undefined;

  function styleForLineIndex(index: number): { color: string; dash: string } {
    const line = lineKeys[index];
    return line?.key === CACHE_TOTAL_KEY
      ? totalLineStyle()
      : chartStyles.get(line?.key ?? "") ?? hashLineStyle(line?.key ?? "");
  }

  function startChartSelection(event: ReactMouseEvent<HTMLDivElement>) {
    const target = event.target as Element;
    if (target.closest(".recharts-legend-wrapper")) return;
    if (!target.closest(".recharts-surface")) return;
    dragStartRef.current = { clientX: event.clientX };
  }

  function finishChartSelection(event: ReactMouseEvent<HTMLDivElement>) {
    const dragStart = dragStartRef.current;
    dragStartRef.current = null;
    if (!dragStart || chartData.length === 0) return;
    const axis = event.currentTarget.querySelector(".recharts-xAxis");
    const bounds = axis?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0) return;
    const indexAt = (clientX: number) =>
      Math.max(
        0,
        Math.min(
          chartData.length - 1,
          Math.round(((clientX - bounds.left) / bounds.width) * (chartData.length - 1)),
        ),
      );
    const firstIndex = indexAt(dragStart.clientX);
    const lastIndex = indexAt(event.clientX);
    const first = chartData[Math.min(firstIndex, lastIndex)]?.day;
    const last = chartData[Math.max(firstIndex, lastIndex)]?.day;
    if (typeof first === "string" && typeof last === "string") {
      if (first === last) onSelectDay(first);
      else onSelectRange(first, last);
    }
  }

  // Nearest-line detection from Recharts' own active payload (exact active
  // index for the mouse position) instead of re-quantizing the x position
  // against axis bounding boxes, which drift from the plot area.
  function trackHoveredLine(state: unknown, event: unknown) {
    const payload = (state as { activePayload?: unknown })?.activePayload;
    const clientY = (event as { clientY?: unknown })?.clientY;
    const yBounds = chartWrapRef.current
      ?.querySelector(".recharts-yAxis")
      ?.getBoundingClientRect();
    if (!Array.isArray(payload) || typeof clientY !== "number" || !yBounds || yBounds.height <= 0) {
      setHoveredLineKey(null);
      return;
    }
    let nearestKey: string | null = null;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const item of payload as Array<{ dataKey?: unknown; value?: unknown }>) {
      const match = /^series(\d+)$/.exec(String(item.dataKey));
      const line = match ? lineKeys[Number(match[1])] : null;
      const ratio = Number(item.value);
      if (!line || !Number.isFinite(ratio)) continue;
      const y = yBounds.bottom - ratio * yBounds.height;
      const distance = Math.abs(clientY - y);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestKey = line.key;
      }
    }
    const nextKey = nearestDistance <= 20 ? nearestKey : null;
    setHoveredLineKey((current) => (current === nextKey ? current : nextKey));
  }

  function onChartKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      setKbActive(true);
      setKbIndex((current) =>
        Math.max(
          0,
          Math.min(
            Math.max(0, chartData.length - 1),
            current + (event.key === "ArrowRight" ? 1 : -1),
          ),
        ),
      );
    } else if (event.key === "Enter" || event.key === " ") {
      const day = chartData[kbIndex]?.day;
      if (typeof day === "string") {
        event.preventDefault();
        onSelectDay(day);
      }
    } else if (event.key === "Escape") {
      setHoveredLineKey(null);
      setKbActive(false);
    }
  }

  return (
    <div className="space-y-3">
      <ChartCard title={t("cacheTrend")} height={300} empty={!trend.loading && !trend.error && !trend.data?.length}>
        <AsyncState loading={trend.loading} error={trend.error} onRetry={trend.refetch}>
        {chartData.length ? (
          <div
            ref={chartWrapRef}
            className="h-full w-full select-none"
            aria-describedby="cache-trend-help"
            onMouseDown={startChartSelection}
            onMouseUp={finishChartSelection}
            onMouseLeave={() => setHoveredLineKey(null)}
            onKeyDownCapture={onChartKeyDown}
          >
            <p className="sr-only" aria-live="polite">
              {typeof kbDay === "string" && kbTotal
                ? t("cacheLiveDay", {
                    day: kbDay,
                    ratio: `${(kbTotal.cacheHitRatio * 100).toLocaleString(lang === "de" ? "de-DE" : "en-US", { maximumFractionDigits: 1 })}%`,
                  })
                : ""}
            </p>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={chartData}
                margin={{ top: 8, right: 12, bottom: 8, left: 0 }}
                accessibilityLayer
                onMouseMove={trackHoveredLine}
              >
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="day" minTickGap={30} />
                <YAxis
                  domain={[0, 1]}
                  tickFormatter={(v: number) => `${Math.round(v * 100)}%`}
                />
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (!active || !payload?.length) return null;
                    const date = String(label ?? "");
                    const locale = lang === "de" ? "de-DE" : "en-US";
                    // Mouse hovering a specific line narrows to total + that
                    // line. Without a hovered line (keyboard navigation),
                    // every charted series is exposed — total alone would
                    // hide the series the user selected in the table.
                    const relevantPayload = payload.filter((item) => {
                      const match = /^series(\d+)$/.exec(
                        String(item.dataKey),
                      );
                      const line = match ? lineKeys[Number(match[1])] : null;
                      if (!line) return false;
                      return (
                        line.key === CACHE_TOTAL_KEY ||
                        focusedLineKey == null ||
                        line.key === focusedLineKey
                      );
                    });
                    return (
                      <div
                        data-testid="cache-trend-tooltip"
                        role="status"
                        aria-live="polite"
                        className="card card-compact w-72 max-w-[calc(100vw-2rem)] overflow-hidden border border-base-300 bg-base-100 text-sm shadow-xl"
                      >
                        <div className="card-body gap-2 p-3">
                          <div className="border-b border-base-300 pb-2 font-semibold">
                            {new Intl.DateTimeFormat(locale, {
                              dateStyle: "medium",
                            }).format(new Date(`${date}T00:00:00`))}
                          </div>
                          <div className={relevantPayload.length > 3 ? "max-h-[50vh] space-y-2 overflow-y-auto pr-1" : "space-y-2"}>
                            {relevantPayload.map((item) => {
                              const match = /^series(\d+)$/.exec(
                                String(item.dataKey),
                              );
                              const index = match ? Number(match[1]) : -1;
                              const line = lineKeys[index];
                              const point = line
                                ? trendByDayAndKey.get(`${date}\u0000${line.key}`)
                                : undefined;
                              if (!line || !point) return null;
                              const style = styleForLineIndex(index);
                              const metrics = [
                                [t("colMessages"), formatInt(point.messageCount, lang)],
                                [t("tokInput"), formatTokens(point.inputTokens)],
                                [t("tokCacheRead"), formatTokens(point.cacheReadTokens)],
                                [t("cacheWriteTokens"), formatTokens(point.cacheWriteTokens)],
                              ];
                              return (
                                <div
                                  key={line.key}
                                  className="border-b border-base-200 pb-2 last:border-0 last:pb-0"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    {/* Series name in base-content color (contrast
                                        in both themes); the line swatch carries
                                        the series color + dash. */}
                                    <span className="inline-flex min-w-0 flex-1 items-center gap-1.5">
                                      <svg aria-hidden="true" width="18" height="8" viewBox="0 0 18 8" className="shrink-0">
                                        <line x1="0" y1="4" x2="18" y2="4" stroke={style.color} strokeWidth="2" strokeDasharray={style.dash} />
                                      </svg>
                                      <span className="min-w-0 flex-1 truncate text-xs font-medium leading-tight text-base-content">
                                        {line.label}
                                      </span>
                                    </span>
                                    <span className="shrink-0 font-semibold tabular-nums">
                                      {(point.cacheHitRatio * 100).toLocaleString(
                                        locale,
                                        { maximumFractionDigits: 1 },
                                      )}
                                      %
                                    </span>
                                  </div>
                                  <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-2">
                                    {metrics.map(([label, value]) => (
                                      <div key={label} className="min-w-0">
                                        <dt className="truncate text-[10px] leading-tight text-base-content">
                                          {label}
                                        </dt>
                                        <dd className="truncate text-xs font-medium tabular-nums">
                                          {value}
                                        </dd>
                                      </div>
                                    ))}
                                  </dl>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    );
                  }}
                />
                {lineKeys.map((line, index) => (
                  <Line
                    key={line.key}
                    type="monotone"
                    dataKey={`series${index}`}
                    name={line.label}
                    stroke={styleForLineIndex(index).color}
                    strokeDasharray={styleForLineIndex(index).dash}
                    strokeWidth={index === 0 ? 3 : 1.5}
                    dot={false}
                    activeDot={{ r: 5, strokeWidth: 2 }}
                    connectNulls={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : !trend.loading && !trend.error ? (
          <EmptyState />
        ) : null}
        </AsyncState>
      </ChartCard>

      {chartData.length > 0 && (
        <details className="card bg-base-200 shadow-sm">
          <summary className="card-body cursor-pointer py-3 font-medium">
            {t("cacheDailyDetails")}
          </summary>
          <div
            className="max-w-full min-w-0 overflow-x-auto px-4 pb-4"
            role="region"
            aria-label={t("cacheDailyCaption")}
            tabIndex={0}
          >
            <table className="table table-sm w-max min-w-full">
              <caption className="py-2 text-left text-sm text-base-content">
                {t("cacheDailyCaption")}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{t("colDate")}</th>
                  {lineKeys.map((line) => (
                    <th key={line.key} scope="col" className="text-right">{line.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {chartData.map((row) => (
                  <tr key={String(row.day)}>
                    <th scope="row" className="text-left font-medium">{String(row.day)}</th>
                    {lineKeys.map((line) => {
                      const point = trendByDayAndKey.get(`${String(row.day)}\u0000${line.key}`);
                      return (
                        <td key={line.key} className="text-right tabular-nums">
                          {point
                            ? `${(point.cacheHitRatio * 100).toLocaleString(lang === "de" ? "de-DE" : "en-US", { maximumFractionDigits: 1 })}%`
                            : "—"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
