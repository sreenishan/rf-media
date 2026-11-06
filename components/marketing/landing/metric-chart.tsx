"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { areaPath, points, smoothPath } from "./chart";

// Illustrative sample data (labelled in the section).
const METRICS = [
  {
    key: "reach",
    label: "Reach",
    total: "48.2K",
    change: "+12.4%",
    max: 4200,
    values: [2100, 2350, 2200, 2800, 2650, 3100, 2950, 3300, 3150, 3650, 3500, 3900, 3800, 4100],
    format: (v: number) => v.toLocaleString("en-IN"),
  },
  {
    key: "engagement",
    label: "Engagement rate",
    total: "4.6%",
    change: "+0.8 pts",
    max: 7,
    values: [3.6, 3.9, 3.7, 4.2, 4.0, 4.5, 4.3, 4.8, 4.6, 5.1, 4.9, 5.4, 5.2, 5.6],
    format: (v: number) => `${v.toFixed(1)}%`,
  },
  {
    key: "clicks",
    label: "Link clicks",
    total: "1,204",
    change: "+9.1%",
    max: 140,
    values: [52, 61, 58, 70, 66, 79, 74, 88, 84, 97, 92, 108, 103, 118],
    format: (v: number) => v.toLocaleString("en-IN"),
  },
] as const;

const W = 640;
const H = 220;

/** Metric chart with tabs and a hover crosshair. Its first line draws on scroll; tab switches redraw it. */
export function MetricChart() {
  const [active, setActive] = React.useState(0);
  const [switched, setSwitched] = React.useState(false);
  const [hover, setHover] = React.useState<number | null>(null);
  const m = METRICS[active]!;
  const pts = points([...m.values], W, H, m.max, 18);
  const svgRef = React.useRef<SVGSVGElement>(null);

  const onMove = (e: React.PointerEvent) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r) return;
    const i = Math.round(((e.clientX - r.left) / r.width) * (m.values.length - 1));
    setHover(Math.max(0, Math.min(m.values.length - 1, i)));
  };
  const hp = hover === null ? null : pts[hover]!;

  return (
    <div>
      <div role="tablist" aria-label="Metric" className="relative grid grid-cols-3 rounded-xl bg-[var(--mk-line)] p-1">
        <span
          aria-hidden
          className="absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-lg bg-surface shadow-[var(--mk-shadow-card)] transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
          style={{ transform: `translateX(${active * 100}%)` }}
        />
        {METRICS.map((x, i) => (
          <button
            key={x.key}
            type="button"
            role="tab"
            aria-selected={active === i}
            onClick={() => {
              setActive(i);
              setSwitched(true);
              setHover(null);
            }}
            className={cn("relative rounded-lg px-2 py-2 text-[12.5px] font-semibold transition-colors sm:text-[13px]", active === i ? "text-fg" : "text-muted hover:text-fg")}
          >
            {x.label}
          </button>
        ))}
      </div>

      <div key={m.key} className={cn(switched && "mk-panel-in")}>
        <div className="mt-5 flex items-end gap-3">
          <p className="text-[clamp(1.9rem,1.4rem+1.6vw,2.6rem)] leading-none font-semibold tracking-[-0.03em] text-fg tabular">{m.total}</p>
          <p className="mb-1 rounded-full bg-success/12 px-2 py-0.5 text-xs font-semibold text-success">{m.change}</p>
          <p className="mb-1 ml-auto text-xs text-muted">Last 14 days</p>
        </div>
        <div className="relative mt-4" onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
          <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full touch-pan-y overflow-visible" aria-label={`${m.label} over the last 14 days (sample data)`} role="img">
            <defs>
              <linearGradient id={`mk-mc-line-${m.key}`} x1="0" x2="1">
                <stop offset="0%" stopColor="#8b5cf6" />
                <stop offset="100%" stopColor="#3b82f6" />
              </linearGradient>
              <linearGradient id={`mk-mc-area-${m.key}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="#6366f1" stopOpacity="0.26" />
                <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
              </linearGradient>
            </defs>
            {[0.2, 0.45, 0.7, 0.95].map((y) => (
              <line key={y} x1="0" x2={W} y1={H * y} y2={H * y} stroke="var(--mk-line)" strokeDasharray="3 6" />
            ))}
            <path d={areaPath(pts, H)} fill={`url(#mk-mc-area-${m.key})`} className={switched ? "mk-panel-in" : "mk-fade-in"} style={{ "--d": "700ms" } as React.CSSProperties} />
            <path
              d={smoothPath(pts)}
              pathLength={1}
              fill="none"
              stroke={`url(#mk-mc-line-${m.key})`}
              strokeWidth="3"
              strokeLinecap="round"
              className={switched ? "mk-draw-now" : "mk-draw"}
              style={{ "--d": "250ms" } as React.CSSProperties}
            />
            {hp && (
              <g>
                <line x1={hp[0]} x2={hp[0]} y1="0" y2={H} stroke="var(--mk-line-strong)" />
                <circle cx={hp[0]} cy={hp[1]} r="11" fill="#6366f1" opacity="0.18" />
                <circle cx={hp[0]} cy={hp[1]} r="5" fill="var(--color-surface)" stroke="#6366f1" strokeWidth="3" />
              </g>
            )}
          </svg>
          {hover !== null && hp && (
            <div
              className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 -translate-y-[calc(100%+6px)] rounded-xl border border-[var(--mk-glass-border)] bg-[var(--mk-panel)] px-3 py-2 text-center shadow-[var(--mk-shadow-card)] backdrop-blur"
              style={{ left: `${(hp[0] / W) * 100}%`, top: `${(hp[1] / H) * 100}%` }}
            >
              <p className="text-[13px] font-semibold text-fg tabular">{m.format(m.values[hover]!)}</p>
              <p className="text-[10.5px] text-muted">{hover === m.values.length - 1 ? "Today" : `${m.values.length - 1 - hover} days ago`}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
