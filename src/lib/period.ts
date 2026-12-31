/**
 * Client-side helpers for the global period filter (the drill-down you get by
 * clicking a bar in the trend chart). A period is identified by its bucket
 * *start* date plus the *unit* (day | week | month | range). `periodRange`
 * expands that into an explicit `from`/`to` window that the API understands,
 * mirroring the server's `bucketDay()` Monday-boundary logic so the two never
 * disagree.
 *
 * This module is the single owner of the period URL contract
 * (`period` / `pperiod` / `periodEnd`): routes and the filter bar read and
 * write the params only through the helpers below, never through literals.
 *
 * `range` is an *explicit* calendar window: `period=<from>&pperiod=range&
 * periodEnd=<to>` (both inclusive, ascending). Unlike day/week/month it is
 * not a bucket start, so a parsed range always carries a valid `end` —
 * the discriminated `ParsedPeriod` type makes a range without `end`
 * unrepresentable.
 */

export type PeriodUnit = "day" | "week" | "month" | "range";
export type BucketUnit = Exclude<PeriodUnit, "range">;

/** A parsed global period filter. `range` always carries its inclusive end. */
export type ParsedPeriod =
  | { start: string; unit: BucketUnit }
  | { start: string; unit: "range"; end: string };

export interface PeriodRange {
  from: string; // YYYY-MM-DD, local time
  to: string; // YYYY-MM-DD, local time
}

/** URL param names of the global period filter (single source of truth). */
export const PERIOD_PARAM = "period";
export const PPERIOD_PARAM = "pperiod";
export const PERIOD_END_PARAM = "periodEnd";
/** All period param names, e.g. for preserving them across navigation. */
export const PERIOD_PARAMS: readonly string[] = [
  PERIOD_PARAM,
  PPERIOD_PARAM,
  PERIOD_END_PARAM,
];

export function isDateString(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00`);
  return !Number.isNaN(date.getTime()) && ymd(date) === value;
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function periodRange(period: ParsedPeriod): PeriodRange;
export function periodRange(start: string, unit: BucketUnit): PeriodRange;
export function periodRange(start: string, unit: "range", end: string): PeriodRange;
export function periodRange(
  startOrPeriod: string | ParsedPeriod,
  unit?: PeriodUnit,
  end?: string,
): PeriodRange {
  const start = typeof startOrPeriod === "string" ? startOrPeriod : startOrPeriod.start;
  const effectiveUnit = typeof startOrPeriod === "string" ? unit : startOrPeriod.unit;
  const effectiveEnd =
    typeof startOrPeriod === "string" ? end : startOrPeriod.unit === "range" ? startOrPeriod.end : undefined;
  if (effectiveUnit === "range") {
    if (!isDateString(start) || !isDateString(effectiveEnd) || effectiveEnd < start) {
      throw new RangeError("An explicit period range requires valid ascending dates");
    }
    return { from: start, to: effectiveEnd };
  }
  if (effectiveUnit === "day") return { from: start, to: start };
  const d = new Date(`${start}T00:00:00`);
  if (effectiveUnit === "month") {
    const first = new Date(d.getFullYear(), d.getMonth(), 1);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    return { from: ymd(first), to: ymd(last) };
  }
  // week: Monday .. Sunday of the week containing `start`
  const sinceMonday = (d.getDay() + 6) % 7;
  const mon = new Date(d);
  mon.setDate(d.getDate() - sinceMonday);
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);
  return { from: ymd(mon), to: ymd(sun) };
}

/** Read the active global period filter, or null when unset/invalid. */
export function readPeriodParam(params: URLSearchParams): ParsedPeriod | null {
  const start = params.get(PERIOD_PARAM);
  const unitRaw = params.get(PPERIOD_PARAM);
  const end = params.get(PERIOD_END_PARAM);
  if (unitRaw === "range") {
    return isDateString(start) && isDateString(end) && end >= start
      ? { start, unit: "range", end }
      : null;
  }
  const unit: BucketUnit | null =
    unitRaw === "day" || unitRaw === "week" || unitRaw === "month" ? unitRaw : null;
  return isDateString(start) && unit ? { start, unit } : null;
}

/** Expanded from/to window for the active period filter, or null when unset. */
export function periodRangeFromParams(params: URLSearchParams): PeriodRange | null {
  const period = readPeriodParam(params);
  return period ? periodRange(period) : null;
}

/** Remove every period param from `params` (in place) and return it. */
export function clearPeriodParams(params: URLSearchParams): URLSearchParams {
  for (const key of PERIOD_PARAMS) params.delete(key);
  return params;
}

/** Write `period` into `params` (a clone; `null` clears), and return the clone. */
export function writePeriodParam(
  params: URLSearchParams,
  period: ParsedPeriod | null,
): URLSearchParams {
  const next = new URLSearchParams(params);
  clearPeriodParams(next);
  if (period) {
    next.set(PERIOD_PARAM, period.start);
    next.set(PPERIOD_PARAM, period.unit);
    if (period.unit === "range") next.set(PERIOD_END_PARAM, period.end);
  }
  return next;
}

/**
 * Write an explicit inclusive calendar window: a single day becomes a `day`
 * period, a multi-day span a `range` period. Assumes valid ascending dates
 * (chart picks and date inputs both guarantee that before calling).
 */
export function writePeriodRange(
  params: URLSearchParams,
  from: string,
  to: string,
): URLSearchParams {
  return writePeriodParam(
    params,
    from === to ? { start: from, unit: "day" } : { start: from, unit: "range", end: to },
  );
}

/** Toggle a bucket period: selecting the already-active period clears it. */
export function togglePeriodParam(
  params: URLSearchParams,
  period: ParsedPeriod,
): URLSearchParams {
  const active = readPeriodParam(params);
  const same =
    active?.start === period.start &&
    active?.unit === period.unit &&
    (active?.unit !== "range" || active.end === (period as { end?: string }).end);
  return writePeriodParam(params, same ? null : period);
}

/** Query string fragment for a period ("" when null), for building links. */
export function periodQueryString(period: ParsedPeriod | null): string {
  if (!period) return "";
  const qs = new URLSearchParams();
  qs.set(PERIOD_PARAM, period.start);
  qs.set(PPERIOD_PARAM, period.unit);
  if (period.unit === "range") qs.set(PERIOD_END_PARAM, period.end);
  return qs.toString();
}

/** Human-readable label for a period, e.g. "18. Aug – 24. Aug 2026" (de). */
export function formatPeriodLabel(
  start: string,
  unit: PeriodUnit,
  loc: string,
  end?: string,
): string {
  if (unit === "day") {
    return new Intl.DateTimeFormat(loc, { dateStyle: "medium" }).format(
      new Date(`${start}T00:00:00`),
    );
  }
  const { from, to } =
    unit === "range"
      ? periodRange(start, "range", end ?? "")
      : periodRange(start, unit);
  const fmt = (d: string) =>
    new Intl.DateTimeFormat(loc, { day: "2-digit", month: "short" }).format(
      new Date(`${d}T00:00:00`),
    );
  const year = new Intl.DateTimeFormat(loc, { year: "numeric" }).format(
    new Date(`${to}T00:00:00`),
  );
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  if (unit === "range") {
    const full = (d: string) =>
      new Intl.DateTimeFormat(loc, { dateStyle: "medium" }).format(
        new Date(`${d}T00:00:00`),
      );
    return `${full(from)} – ${full(to)}`;
  }
  return sameMonth ? `${fmt(from)} – ${fmt(to)} ${year}` : `${fmt(from)} – ${fmt(to)}`;
}
