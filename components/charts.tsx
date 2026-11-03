"use client";

import * as React from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import { Table2, LineChart } from "lucide-react";
import { Segmented } from "@/components/ui/tabs";
import { Tooltip } from "@/components/ui/tooltip";
import { cn, formatNumber, formatPercent } from "@/lib/utils";

const PRIMARY = "#4f46e5";
const AXIS = "#9a9aa2";
const GRID = "#efefec";

type TrendPoint = { date: string; reach: number; engagements: number; followers: number };
type TrendMetric = "reach" | "engagements" | "followers";
const METRIC_LABEL: Record<TrendMetric, string> = { reach: "Reach", engagements: "Engagements", followers: "Followers" };

const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

/** Single-series trend with a metric switch (one y-axis — measures of different scale are never overlaid). */
export function TrendChart({ data, height = 240, metrics = ["reach", "engagements", "followers"] }: { data: TrendPoint[]; height?: number; metrics?: TrendMetric[] }) {
  const [metric, setMetric] = React.useState<TrendMetric>(metrics[0]!);
  const [table, setTable] = React.useState(false);
  const values = data.map((d) => d[metric]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const domain: [number, number] = metric === "followers" ? [Math.floor(min * 0.995), Math.ceil(max * 1.005)] : [0, "auto" as unknown as number];
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <Segmented value={metric} onChange={setMetric} options={metrics.map((m) => ({ value: m, label: METRIC_LABEL[m] }))} />
        <Tooltip content={table ? "Show chart" : "Show as table"}>
          <button type="button" onClick={() => setTable((t) => !t)} className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-fg" aria-label={table ? "Show chart" : "Show as table"}>
            {table ? <LineChart className="size-4" /> : <Table2 className="size-4" />}
          </button>
        </Tooltip>
      </div>
      {table ? (
        <div className="max-h-[260px] overflow-y-auto rounded-lg border border-border scrollbar-thin">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-subtle">
              <tr>
                <th className="px-3 py-2 text-left font-medium text-muted">Date</th>
                <th className="px-3 py-2 text-right font-medium text-muted">{METRIC_LABEL[metric]}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.date} className="border-t border-border">
                  <td className="px-3 py-1.5 text-fg-2">{shortDate(d.date)}</td>
                  <td className="px-3 py-1.5 text-right text-fg tabular">{formatNumber(d[metric])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div style={{ height }} role="img" aria-label={`${METRIC_LABEL[metric]} per day`}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={PRIMARY} stopOpacity={0.16} />
                  <stop offset="100%" stopColor={PRIMARY} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke={GRID} />
              <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fill: AXIS, fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={28} />
              <YAxis domain={domain} tickFormatter={(v) => formatNumber(v, { compact: true })} tick={{ fill: AXIS, fontSize: 11 }} axisLine={false} tickLine={false} width={48} />
              <RTooltip
                cursor={{ stroke: "#d4d4cf", strokeWidth: 1 }}
                content={({ active, payload, label }) =>
                  active && payload?.length ? (
                    <div className="rounded-lg border border-border bg-surface px-3 py-2 text-xs shadow-[var(--shadow-pop)]">
                      <p className="text-muted">{shortDate(String(label))}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 font-medium text-fg tabular">
                        <span className="size-2 rounded-full" style={{ background: PRIMARY }} />
                        {METRIC_LABEL[metric]}: {formatNumber(Number(payload[0]!.value))}
                      </p>
                    </div>
                  ) : null
                }
              />
              <Area type="monotone" dataKey={metric} stroke={PRIMARY} strokeWidth={2} fill="url(#trendFill)" activeDot={{ r: 4, stroke: "#fff", strokeWidth: 2 }} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

/** Horizontal comparison bars (single hue; the label carries identity). */
export function CompareBars({
  rows,
  valueLabel = "Engagement rate",
  unit = "percent",
  baseline,
}: {
  rows: { label: string; value: number | null; meta?: string; color?: string }[];
  valueLabel?: string;
  /** Serializable so server components can pass it: "percent" → 4.2%, "index" → 1.25× */
  unit?: "percent" | "index";
  baseline?: { value: number; label: string } | null;
}) {
  const format = (v: number) => (unit === "index" ? `${v.toFixed(2)}×` : formatPercent(v));
  const max = Math.max(...rows.map((r) => r.value ?? 0), baseline?.value ?? 0, 0.0001);
  return (
    <div>
      <ul className="space-y-3" aria-label={valueLabel}>
        {rows.map((r) => (
          <li key={r.label}>
            <div className="mb-1 flex items-baseline justify-between gap-3 text-[13px]">
              <span className="flex min-w-0 items-center gap-2 truncate text-fg">
                {r.color && <span className="size-2 shrink-0 rounded-full" style={{ background: r.color }} />}
                {r.label}
              </span>
              <span className="shrink-0 text-fg tabular">
                {r.value === null ? "—" : format(r.value)}
                {r.meta && <span className="ml-1.5 text-xs text-muted">{r.meta}</span>}
              </span>
            </div>
            <Tooltip content={`${r.label}: ${r.value === null ? "no data" : format(r.value)}${r.meta ? ` (${r.meta})` : ""}`}>
              <div className="relative h-2 rounded-full bg-hover">
                <div className="h-full rounded-full bg-primary" style={{ width: `${((r.value ?? 0) / max) * 100}%` }} />
                {baseline && <span className="absolute -top-1 h-4 w-px bg-fg/40" style={{ left: `${(baseline.value / max) * 100}%` }} aria-hidden />}
              </div>
            </Tooltip>
          </li>
        ))}
      </ul>
      {baseline && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-muted">
          <span className="inline-block h-3 w-px bg-fg/40" /> {baseline.label}
        </p>
      )}
    </div>
  );
}

// Sequential single-hue ramp (light → dark indigo), lightness monotonic.
const RAMP = ["#eef0ff", "#d9dcfd", "#bcc1fa", "#9aa0f4", "#767ced", "#5552e3", "#4338ca", "#352d9e"];

export type HeatCell = { day: number; window: number; samples: number; index: number | null };

/** Weekday × time-window heatmap. Cells under the sample threshold are hatched and never coloured as strong. */
export function Heatmap({
  cells,
  days,
  windows,
  minSamples,
  highlight = [],
  metricLabel,
}: {
  cells: HeatCell[];
  days: readonly string[];
  windows: readonly { label: string }[];
  minSamples: number;
  highlight?: { day: number; window: number }[];
  metricLabel: string;
}) {
  const color = (idx: number) => RAMP[Math.max(0, Math.min(RAMP.length - 1, Math.round(((idx - 0.5) / 1.1) * (RAMP.length - 1))))]!;
  const order = [0, 1, 2, 3, 4, 5, 6]; // windows in display order (morning → night, then late night)
  return (
    <div className="overflow-x-auto scrollbar-thin">
      <table className="w-full min-w-[560px] border-separate border-spacing-[3px] text-xs" aria-label={`${metricLabel} by weekday and time`}>
        <thead>
          <tr>
            <th className="w-12" />
            {order.map((w) => (
              <th key={w} className="pb-1 text-center font-medium whitespace-nowrap text-muted">
                {windows[w]!.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[1, 2, 3, 4, 5, 6, 0].map((d) => (
            <tr key={d}>
              <th className="pr-1 text-left font-medium text-muted">{days[d]}</th>
              {order.map((w) => {
                const c = cells.find((x) => x.day === d && x.window === w);
                const thin = !c || c.samples < minSamples || c.index === null;
                const hi = highlight.some((h) => h.day === d && h.window === w);
                const text = !c || c.index === null ? "No posts" : `${c.index.toFixed(2)}× typical · ${c.samples} post${c.samples === 1 ? "" : "s"}${c.samples < minSamples ? " (too few to recommend)" : ""}`;
                return (
                  <td key={w} className="p-0">
                    <Tooltip content={`${days[d]} ${windows[w]!.label}: ${text}`}>
                      <div
                        tabIndex={0}
                        className={cn(
                          "flex h-9 items-center justify-center rounded-md text-[11px] tabular outline-offset-1",
                          hi && "ring-2 ring-fg ring-offset-1 ring-offset-surface",
                          thin ? "bg-subtle text-faint" : (c!.index ?? 0) > 1.15 ? "text-white" : "text-fg-2",
                        )}
                        style={
                          thin
                            ? { backgroundImage: "repeating-linear-gradient(45deg, transparent 0 5px, rgba(0,0,0,0.04) 5px 6px)" }
                            : { backgroundColor: color(c!.index!) }
                        }
                      >
                        {c && c.index !== null ? `${c.index.toFixed(1)}×` : ""}
                      </div>
                    </Tooltip>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
        <span className="flex items-center gap-1.5">
          Below typical
          <span className="flex">
            {RAMP.map((c) => (
              <span key={c} className="h-2.5 w-4" style={{ background: c }} />
            ))}
          </span>
          Above typical
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-4 rounded-sm bg-subtle" style={{ backgroundImage: "repeating-linear-gradient(45deg, transparent 0 3px, rgba(0,0,0,0.08) 3px 4px)" }} />
          Fewer than {minSamples} posts
        </span>
        {highlight.length > 0 && (
          <span className="flex items-center gap-1.5">
            <span className="size-3 rounded-sm ring-2 ring-fg" /> Recommended
          </span>
        )}
      </div>
    </div>
  );
}

/** Tiny sparkline for stat tiles (no axes; decorative, values are in the tile). */
export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  if (values.length < 2) return null;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${30 - ((v - min) / (max - min || 1)) * 28 - 1}`).join(" ");
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className={cn("h-8 w-full", className)} aria-hidden>
      <polyline points={pts} fill="none" stroke={PRIMARY} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}
