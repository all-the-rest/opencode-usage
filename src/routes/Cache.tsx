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
import type { CacheGroupBy } from "../lib/types";
import { formatInt, formatTokens } from "../lib/format";
import { t, useLang } from "../lib/i18n";
import { ChartCard } from "../components/ChartCard";
import { AsyncState, EmptyState } from "../components/Async";
import { readPeriodParam } from "../components/ProjectFilterBar";
import { periodRange } from "../lib/period";

const groupings: CacheGroupBy[] = ["model", "provider", "family"];

export default function Cache() {
  const [params, setParams] = useSearchParams();
  const lang = useLang();
  const groupBy = groupings.includes(params.get("cacheBy") as CacheGroupBy)
    ? (params.get("cacheBy") as CacheGroupBy)
    : "model";
  const project = params.get("project") ?? "";
  const period = readPeriodParam(params);
  const range = period ? periodRange(period.start, period.unit) : null;
  const opts = { project: project || undefined, from: range?.from, to: range?.to };
  const groups = usePoll((signal) => getCacheGroups(groupBy, signal, opts));
  const trend = usePoll((signal) => getCacheTrend(signal, opts));

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold">{t("cacheHitRate")}</h1>
      <div role="tablist" className="tabs tabs-box">
        {groupings.map((value) => (
          <button key={value} role="tab" className={`tab ${groupBy === value ? "tab-active" : ""}`}
            aria-selected={groupBy === value}
            onClick={() => {
              const next = new URLSearchParams(params);
              next.set("cacheBy", value);
              setParams(next);
            }}>{t(`cacheGroup${value[0]!.toUpperCase()}${value.slice(1)}` as "cacheGroupModel")}</button>
        ))}
      </div>
      <ChartCard title={t("cacheTrend")} height={300} empty={!trend.loading && !trend.error && !trend.data?.length}>
        <AsyncState loading={trend.loading} error={trend.error} onRetry={trend.refetch}>
        {trend.data?.length ? <ResponsiveContainer width="100%" height="100%">
          <LineChart data={trend.data} margin={{ top: 8, right: 12, bottom: 8, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="day" minTickGap={30} />
            <YAxis domain={[0, 1]} tickFormatter={(v: number) => `${Math.round(v * 100)}%`} />
            <Tooltip formatter={(v) => `${Math.round(Number(v) * 100)}%`} />
            <Line type="monotone" dataKey="hitRate" name={t("cacheHitRate")} stroke="var(--color-primary)" dot={false} />
          </LineChart>
        </ResponsiveContainer> : !trend.loading && !trend.error ? <EmptyState /> : null}
        </AsyncState>
      </ChartCard>
      <AsyncState loading={groups.loading} error={groups.error} onRetry={groups.refetch}>
      <div className="overflow-x-auto">
        <table className="table table-zebra">
          <thead><tr><th>{t("cacheGroupLabel")}</th><th className="text-right">{t("cacheHitRate")}</th>
            <th className="text-right">{t("colMessages")}</th><th className="text-right">{t("tokInput")}</th>
            <th className="text-right">{t("tokCacheRead")}</th><th className="text-right">{t("cacheWriteTokens")}</th></tr></thead>
          <tbody>{(groups.data ?? []).map((row) => <tr key={row.key}>
            <th>{row.label}</th><td className="text-right">{(row.hitRate * 100).toLocaleString(lang === "de" ? "de-DE" : "en-US", { maximumFractionDigits: 1 })}%</td>
            <td className="text-right">{formatInt(row.messageCount, lang)}</td>
            <td className="text-right">{formatTokens(row.inputTokens)}</td>
            <td className="text-right">{formatTokens(row.cacheReadTokens)}</td>
            <td className="text-right">{formatTokens(row.cacheWriteTokens)}</td>
          </tr>)}</tbody>
        </table>
        {!groups.data?.length && <EmptyState />}
      </div>
      </AsyncState>
    </div>
  );
}
