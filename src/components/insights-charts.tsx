import { useId, useState, type ReactNode } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { insightDate, insightNumber } from "@/lib/social-insights-report";

export const INSIGHT_COLORS = ["#3478f6", "#13a895", "#8b5cf6", "#f59e0b", "#ec4899", "#64748b"];
export type InsightSlice = { label: string; value: number; color?: string };

export function InsightChartCard({
  title,
  description,
  action,
  children,
  className = "",
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`min-w-0 rounded-2xl border border-black/[0.07] bg-white p-5 sm:p-6 ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-ui-sans text-base font-semibold tracking-tight">{title}</h3>
          {description && (
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p>
          )}
        </div>
        {action}
      </div>
      <div className="mt-5">{children}</div>
    </section>
  );
}

export function InsightBars({
  rows,
  label,
  format = insightNumber,
  limit = 6,
}: {
  rows: InsightSlice[];
  label: string;
  format?: (value: number) => string;
  limit?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const max = Math.max(...rows.map((row) => row.value), 1);
  const visible = expanded ? rows : rows.slice(0, limit);
  return (
    <div aria-label={label} role="figure">
      <dl className={`space-y-4 ${expanded ? "max-h-96 overflow-y-auto pr-2" : ""}`}>
        {visible.map((row, index) => (
          <div key={row.label}>
            <div className="mb-2 flex items-baseline justify-between gap-4 text-xs">
              <dt className="min-w-0 break-words font-medium">{row.label}</dt>
              <dd
                className="shrink-0 font-semibold tabular-nums"
                title={row.value.toLocaleString()}
              >
                {format(row.value)}
              </dd>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
              <div
                className="h-full rounded-full motion-safe:transition-[width] motion-safe:duration-300"
                style={{
                  width: `${(row.value / max) * 100}%`,
                  backgroundColor: row.color || INSIGHT_COLORS[index % INSIGHT_COLORS.length],
                }}
              />
            </div>
          </div>
        ))}
      </dl>
      {!rows.length && (
        <p className="py-8 text-center text-sm text-muted-foreground">No data for this period.</p>
      )}
      {rows.length > limit && (
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="mt-4 text-xs font-semibold text-primary"
          aria-expanded={expanded}
        >
          {expanded ? "Show less" : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}

export function InsightDonut({
  rows,
  label,
  centerLabel = "Reported",
  totalLabel,
}: {
  rows: InsightSlice[];
  label: string;
  centerLabel?: string;
  totalLabel?: string;
}) {
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  let start = 0;
  const stops = rows.map((row, index) => {
    const end = start + (total ? (row.value / total) * 100 : 0);
    const stop = `${row.color || INSIGHT_COLORS[index % INSIGHT_COLORS.length]} ${start}% ${end}%`;
    start = end;
    return stop;
  });
  return (
    <div
      role="figure"
      aria-label={label}
      className="flex flex-wrap items-center justify-center gap-6"
    >
      <div
        className="relative grid size-40 shrink-0 place-items-center rounded-full"
        aria-hidden="true"
        style={{ background: total ? `conic-gradient(${stops.join(",")})` : "#f1f5f9" }}
      >
        <div className="flex size-[118px] flex-col items-center justify-center rounded-full bg-white">
          <span className="text-2xl font-semibold tabular-nums">
            {totalLabel || insightNumber(total)}
          </span>
          <span className="mt-1 text-[10px] text-muted-foreground">{centerLabel}</span>
        </div>
      </div>
      <dl className="min-w-[140px] flex-1 space-y-3 text-xs">
        {rows.map((row, index) => (
          <div className="flex items-center justify-between gap-5" key={row.label}>
            <dt className="flex min-w-0 items-center gap-2">
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ background: row.color || INSIGHT_COLORS[index % INSIGHT_COLORS.length] }}
                aria-hidden="true"
              />
              <span className="break-words">{row.label}</span>
            </dt>
            <dd
              className="shrink-0 text-right font-semibold tabular-nums"
              title={`${row.value.toLocaleString()} ${row.label}`}
            >
              {insightNumber(row.value)}{" "}
              <span className="ml-1 font-normal text-muted-foreground">
                {total ? `${((row.value / total) * 100).toFixed(1)}%` : ""}
              </span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function InsightTrend({
  points,
  label,
  color = INSIGHT_COLORS[0],
  format = insightNumber,
  height = 280,
  zeroBaseline = true,
}: {
  points: Array<{ date: string; value: number | null; caption?: string }>;
  label: string;
  color?: string;
  format?: (value: number) => string;
  height?: number;
  zeroBaseline?: boolean;
}) {
  const id = useId().replaceAll(":", "");
  const available = points.some((point) => point.value !== null);
  const hasCaptions = points.some((point) => point.caption);
  const longHistory =
    points.length > 1 &&
    Date.parse(points.at(-1)!.date) - Date.parse(points[0].date) > 366 * 86_400_000;
  const axisDate = (value: string) =>
    longHistory
      ? new Date(value).toLocaleDateString("en", {
          month: "short",
          year: "2-digit",
          timeZone: "UTC",
        })
      : insightDate(value);
  return (
    <div className="min-w-0" role="figure" aria-label={`${label} chart`}>
      {available ? (
        <div style={{ height }} className="w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <AreaChart
              data={points}
              margin={{ top: 12, right: 28, bottom: 0, left: -12 }}
              accessibilityLayer
            >
              <defs>
                <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={0.22} />
                  <stop offset="100%" stopColor={color} stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="#e9edf3" strokeDasharray="4 4" />
              <XAxis
                dataKey="date"
                tickFormatter={axisDate}
                tickLine={false}
                axisLine={false}
                minTickGap={40}
                tick={{ fontSize: 11, fill: "#64748b" }}
              />
              <YAxis
                tickFormatter={format}
                axisLine={false}
                tickLine={false}
                width={64}
                tick={{ fontSize: 11, fill: "#64748b" }}
                domain={zeroBaseline ? [0, "auto"] : ["auto", "auto"]}
              />
              <Tooltip
                labelFormatter={(value, payload) => {
                  const caption = payload[0]?.payload?.caption;
                  const date = new Date(String(value)).toLocaleDateString("en", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                    timeZone: "UTC",
                  });
                  return `${date}${caption ? ` · ${String(caption).slice(0, 100)}` : ""}`;
                }}
                formatter={(value) => [format(Number(value)), label]}
                contentStyle={{ borderRadius: 12, border: "1px solid #e2e8f0", fontSize: 12 }}
              />
              <Area
                dataKey="value"
                name={label}
                type="linear"
                stroke={color}
                strokeWidth={2.5}
                fill={`url(#${id})`}
                connectNulls={false}
                isAnimationActive={false}
                dot={points.filter((point) => point.value != null).length === 1 ? { r: 4 } : false}
                activeDot={{ r: 5 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="grid min-h-48 place-items-center rounded-xl bg-slate-50 p-6 text-center text-sm text-muted-foreground">
          No {label.toLowerCase()} reported for this period.
        </div>
      )}
      <details className="mt-3 text-xs text-muted-foreground">
        <summary className="w-fit cursor-pointer hover:text-foreground">View chart data</summary>
        <div className="mt-2 max-h-56 overflow-auto">
          <table className="w-full text-left tabular-nums">
            <caption className="sr-only">{label} by date</caption>
            <thead>
              <tr>
                <th className="py-2 font-medium">Date (UTC)</th>
                {hasCaptions && <th className="px-3 py-2 font-medium">Video</th>}
                <th className="py-2 text-right font-medium">{label}</th>
              </tr>
            </thead>
            <tbody>
              {points.map((point, index) => (
                <tr key={`${point.date}:${index}`} className="border-t border-border">
                  <td className="py-1.5">{point.date}</td>
                  {hasCaptions && <td className="min-w-40 px-3 py-1.5">{point.caption}</td>}
                  <td className="py-1.5 text-right">
                    {point.value == null
                      ? "Not reported"
                      : point.value.toLocaleString("en", { maximumFractionDigits: 3 })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
