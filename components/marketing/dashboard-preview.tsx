import { ArrowUpRight, CalendarDays, Clock, Lightbulb } from "lucide-react";
import { PlatformIcon } from "@/components/domain";
import { cn } from "@/lib/utils";

const stats = [
  { label: "Reach", value: "48.2K", delta: "+12.4%" },
  { label: "Engagement rate", value: "4.6%", delta: "+0.8 pts" },
  { label: "Followers", value: "+318", delta: "30 days" },
  { label: "Link clicks", value: "1,204", delta: "+9.1%" },
];

const series = [22, 26, 24, 31, 29, 35, 33, 38, 36, 42, 40, 47, 45, 52];
const prev = [20, 21, 23, 22, 25, 24, 26, 25, 28, 27, 29, 28, 30, 31];

function path(values: number[], w: number, h: number) {
  const max = 60;
  return values
    .map((v, i) => `${i === 0 ? "M" : "L"}${((i / (values.length - 1)) * w).toFixed(1)},${(h - (v / max) * h).toFixed(1)}`)
    .join(" ");
}

/** Stylised, static mock of the app dashboard. All numbers are illustrative. */
export function DashboardPreview() {
  const w = 520;
  const h = 140;
  return (
    <figure className="mx-auto max-w-5xl">
      <div className="overflow-hidden rounded-2xl border border-border bg-surface p-1.5 shadow-[0_30px_80px_-30px_rgb(24_24_27/0.25)]">
        <div className="rounded-xl border border-border bg-bg">
          <div className="flex items-center gap-1.5 border-b border-border px-4 py-2.5">
            <span className="size-2.5 rounded-full bg-border-strong" />
            <span className="size-2.5 rounded-full bg-border-strong" />
            <span className="size-2.5 rounded-full bg-border-strong" />
            <span className="ml-3 text-xs font-medium text-muted">Dashboard · Bloom Café (sample)</span>
          </div>
          <div className="grid gap-3 p-3 sm:p-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {/* Phones show two tiles to keep the mock short; the rest are decorative. */}
              {stats.map((s, i) => (
                <div key={s.label} className={cn("rounded-lg border border-border bg-surface p-3", i > 1 && "hidden sm:block")}>
                  <p className="text-[11px] font-medium text-muted">{s.label}</p>
                  <p className="mt-1 text-lg font-semibold tracking-tight tabular">{s.value}</p>
                  <p className="text-[11px] font-medium text-success">{s.delta}</p>
                </div>
              ))}
            </div>
            <div className="grid gap-3 lg:grid-cols-[1.6fr_1fr]">
              <div className="rounded-lg border border-border bg-surface p-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold">Reach trend</p>
                  <p className="text-[11px] text-muted">Last 14 days vs previous</p>
                </div>
                <svg viewBox={`0 0 ${w} ${h}`} className="mt-3 h-24 w-full sm:h-32" preserveAspectRatio="none" aria-hidden>
                  {[0.25, 0.5, 0.75].map((y) => (
                    <line key={y} x1="0" x2={w} y1={h * y} y2={h * y} stroke="var(--color-border)" strokeDasharray="3 4" />
                  ))}
                  <path d={`${path(series, w, h)} L${w},${h} L0,${h} Z`} fill="var(--color-primary)" opacity="0.08" />
                  <path d={path(prev, w, h)} fill="none" stroke="var(--color-faint)" strokeWidth="1.5" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
                  <path d={path(series, w, h)} fill="none" stroke="var(--color-primary)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
                </svg>
              </div>
              <div className="rounded-lg border border-border bg-surface p-3">
                <p className="flex items-center gap-1.5 text-xs font-semibold">
                  <Lightbulb className="size-3.5 text-primary" /> Next best actions
                </p>
                <ul className="mt-2.5 space-y-2">
                  {[
                    ["Add a booking link to your bio", "High priority"],
                    ["Test a second Reel on Thursday evening", "Medium confidence"],
                    ["Repeat your best pillar: Behind the scenes", "Based on 18 posts"],
                  ].map(([t, m]) => (
                    <li key={t} className="rounded-md bg-subtle px-2.5 py-2">
                      <p className="text-[12px] font-medium text-fg">{t}</p>
                      <p className="text-[11px] text-muted">{m}</p>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="hidden rounded-lg border border-border bg-surface p-3 sm:block">
                <p className="flex items-center gap-1.5 text-xs font-semibold">
                  <CalendarDays className="size-3.5 text-primary" /> Upcoming
                </p>
                <ul className="mt-2 space-y-1.5">
                  {[
                    ["instagram", "Weekend brunch menu", "Sat · 10:30"],
                    ["facebook", "Meet our new barista", "Sun · 18:00"],
                    ["linkedin", "We're hiring kitchen staff", "Mon · 09:00"],
                  ].map(([p, t, d]) => (
                    <li key={t} className="flex items-center gap-2.5 text-[12px]">
                      <PlatformIcon platform={p!} size="sm" />
                      <span className="flex-1 truncate text-fg-2">{t}</span>
                      <span className="text-muted tabular">{d}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-lg border border-border bg-surface p-3">
                <p className="flex items-center gap-1.5 text-xs font-semibold">
                  <Clock className="size-3.5 text-primary" /> Best time to post
                </p>
                <p className="mt-2 text-[13px] font-medium">Thursday, 7–9 PM</p>
                <p className="text-[11px] text-muted">Engagement 1.4× your median · 12 posts · Medium confidence</p>
                <p className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-primary">
                  Why this time <ArrowUpRight className="size-3" />
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-xs text-muted">
        Illustrative preview with sample data for a fictional business — not real customer results.
      </figcaption>
    </figure>
  );
}
