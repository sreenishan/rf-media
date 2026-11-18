"use client";

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import { formatNumber } from "@/lib/utils";

// Theme variables, so the chart follows light and dark mode.
const PRIMARY = "var(--color-chart-line)";
const AXIS = "var(--color-chart-axis)";
const GRID = "var(--color-chart-grid)";
const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

/** The Recharts part of TrendChart, split out so it loads in a separate chunk. */
export function TrendArea({
  data,
  metric,
  metricLabel,
  domain,
}: {
  data: { date: string }[];
  metric: string;
  metricLabel: string;
  domain: [number, number];
}) {
  return (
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
          cursor={{ stroke: "var(--color-chart-cursor)", strokeWidth: 1 }}
          content={({ active, payload, label }) =>
            active && payload?.length ? (
              <div className="rounded-2xl border border-border bg-surface px-3 py-2 text-xs shadow-[var(--shadow-pop)]">
                <p className="text-muted">{shortDate(String(label))}</p>
                <p className="mt-0.5 flex items-center gap-1.5 font-medium text-fg tabular">
                  <span className="size-2 rounded-full" style={{ background: PRIMARY }} />
                  {metricLabel}: {formatNumber(Number(payload[0]!.value))}
                </p>
              </div>
            ) : null
          }
        />
        <Area type="monotone" dataKey={metric} stroke={PRIMARY} strokeWidth={2} fill="url(#trendFill)" activeDot={{ r: 4, stroke: "var(--color-surface)", strokeWidth: 2 }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}
