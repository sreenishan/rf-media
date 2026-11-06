import {
  BarChart3,
  CalendarDays,
  ChartLine,
  ClipboardCheck,
  Clock,
  Flag,
  LayoutDashboard,
  Lightbulb,
  RefreshCw,
  Send,
  Sparkles,
  WandSparkles,
} from "lucide-react";
import { LogoMark } from "@/components/logo";
import { PlatformIcon } from "@/components/domain";
import { Count } from "@/components/marketing/count";
import { WIDE } from "@/components/marketing/section";
import { cn } from "@/lib/utils";
import { areaPath, points, smoothPath } from "./chart";

const d = (ms: number) => ({ "--d": `${ms}ms` }) as React.CSSProperties;

// Illustrative sample data for a fictional business (labelled in the caption).
const KPIS = [
  { label: "Reach", value: 48.2, text: "48.2K", decimals: 1, prefix: "", suffix: "K", delta: "+12.4%", spark: [12, 14, 13, 17, 16, 20, 23] },
  { label: "Engagement rate", value: 4.6, text: "4.6%", decimals: 1, prefix: "", suffix: "%", delta: "+0.8 pts", spark: [10, 11, 10, 12, 13, 12, 15] },
  { label: "New followers", value: 318, text: "+318", decimals: 0, prefix: "+", suffix: "", delta: "30 days", spark: [8, 9, 11, 10, 13, 15, 17] },
  { label: "Link clicks", value: 1204, text: "1,204", decimals: 0, prefix: "", suffix: "", delta: "+9.1%", spark: [9, 12, 11, 14, 13, 16, 18] },
];
const SERIES = [22, 26, 24, 31, 29, 35, 33, 38, 36, 42, 40, 47, 45, 52];
const PREV = [20, 21, 23, 22, 25, 24, 26, 25, 28, 27, 29, 28, 30, 31];
const ACTIONS = [
  { title: "Add a booking link to your bio", meta: "High priority · Low effort", dot: "bg-danger" },
  { title: "Test a second Reel on Thursday evening", meta: "Medium confidence · 12 posts", dot: "bg-warning" },
  { title: "Repeat your best pillar: Behind the scenes", meta: "Based on 18 posts", dot: "bg-success" },
];
const UPCOMING = [
  ["instagram", "Weekend brunch menu", "Sat · 10:30", "Scheduled"],
  ["facebook", "Meet our new barista", "Sun · 18:00", "Approved"],
  ["linkedin", "We're hiring kitchen staff", "Mon · 09:00", "In review"],
] as const;
const DAYS = ["M", "T", "W", "T", "F", "S", "S"];
// Morning / afternoon / evening engagement index; Thursday evening is the standout.
const HEAT = [
  [0.4, 0.5, 0.6, 0.5, 0.4, 0.8, 0.7],
  [0.6, 0.7, 0.5, 0.7, 0.6, 0.9, 0.8],
  [0.8, 0.9, 0.9, 1, 0.7, 0.6, 0.5],
];
const NAV = [
  { icon: LayoutDashboard, label: "Dashboard", active: true },
  { icon: ClipboardCheck, label: "Account audit" },
  { icon: WandSparkles, label: "AI studio" },
  { icon: CalendarDays, label: "Calendar" },
  { icon: ChartLine, label: "Analytics" },
  { icon: Send, label: "Publishing" },
];

function Spark({ values, delay }: { values: number[]; delay: number }) {
  const pts = points(values, 80, 26, 26, 3);
  return (
    <svg viewBox="0 0 80 26" className="h-6 w-20" aria-hidden>
      <path d={smoothPath(pts)} pathLength={1} fill="none" stroke="var(--color-success)" strokeWidth="1.75" strokeLinecap="round" className="mk-draw" style={d(delay)} />
    </svg>
  );
}

export function DashboardShowcase() {
  const W = 600;
  const H = 190;
  const main = points(SERIES, W, H, 60, 14);
  const prev = points(PREV, W, H, 60, 14);
  const last = main[main.length - 1]!;

  return (
    <section className={cn(WIDE, "relative pb-24 sm:pb-32")} aria-label="Product preview">
      {/* Light pooling under the product */}
      <div aria-hidden className="mk-blob top-24 left-1/2 h-[34rem] w-[min(68rem,120vw)] -translate-x-1/2 opacity-80" style={{ "--c": "var(--mk-glow-indigo)" } as React.CSSProperties} />

      <figure className="relative mx-auto max-w-[1120px]">
        <div data-reveal="tilt" data-anim className="relative">
          <div className="mk-float-slow">
            {/* Floating callouts beside the product (wide screens) */}
            <div aria-hidden className="mk-stagger absolute top-[30%] -left-16 z-20 hidden min-[1280px]:block min-[1440px]:-left-28" style={d(1700)}>
              <div className="mk-float" style={d(400)}>
                <div className="mk-glass w-60 rounded-2xl p-3.5 shadow-[var(--mk-shadow-xl)]">
                  <p className="flex items-center gap-2 text-[13px] font-semibold text-fg">
                    <span className="flex size-6 items-center justify-center rounded-lg bg-brand-gradient text-white">
                      <Clock className="size-3.5" />
                    </span>
                    Best time to post
                  </p>
                  <p className="mt-2 text-[15px] font-semibold text-fg">Thursday, 6–9 PM</p>
                  <p className="text-[11.5px] text-muted">1.5× your median engagement · 24 posts</p>
                </div>
              </div>
            </div>
            <div aria-hidden className="mk-stagger absolute -right-14 bottom-[18%] z-20 hidden min-[1280px]:block min-[1440px]:-right-28" style={d(2000)}>
              <div className="mk-float" style={d(1200)}>
                <div className="mk-glass w-64 rounded-2xl p-3.5 shadow-[var(--mk-shadow-xl)]">
                  <p className="flex items-center gap-2 text-[13px] font-semibold text-fg">
                    <span className="flex size-6 items-center justify-center rounded-lg bg-warning/15 text-warning">
                      <Flag className="size-3.5" />
                    </span>
                    Claim flagged before posting
                  </p>
                  <p className="mt-1.5 text-[12px] leading-snug text-muted">“Best in town” isn&apos;t in your brand profile. Remove it or confirm it&apos;s true.</p>
                </div>
              </div>
            </div>

            {/* App frame */}
            <div className="rounded-[22px] border border-[var(--mk-glass-border)] bg-[var(--mk-panel)] p-1.5 shadow-[var(--mk-shadow-xl)] sm:p-2" aria-hidden>
              <div className="overflow-hidden rounded-[16px] border border-[var(--mk-line)] bg-bg">
                {/* Browser chrome */}
                <div className="flex items-center gap-2 border-b border-[var(--mk-line)] px-4 py-2.5">
                  <span className="size-2.5 rounded-full bg-[#ff5f57]/80" />
                  <span className="size-2.5 rounded-full bg-[#febc2e]/80" />
                  <span className="size-2.5 rounded-full bg-[#28c840]/80" />
                  <span className="mx-auto hidden rounded-md border border-[var(--mk-line)] bg-surface px-10 py-0.5 text-[11px] text-muted sm:block">RF Media · Dashboard</span>
                </div>
                <div className="grid md:grid-cols-[190px_minmax(0,1fr)]">
                  {/* Sidebar */}
                  <div className="hidden flex-col gap-0.5 border-r border-[var(--mk-line)] bg-surface/60 p-3 md:flex">
                    <div className="mb-3 flex items-center gap-2 px-1.5">
                      <LogoMark className="size-6 rounded-md [&_svg]:size-3.5" />
                      <span className="text-[13px] font-semibold text-fg">RF Media</span>
                    </div>
                    {NAV.map((n, i) => (
                      <div
                        key={n.label}
                        className={cn(
                          "mk-stagger flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12px] font-medium",
                          n.active ? "bg-[var(--mk-line)] text-fg" : "text-muted",
                        )}
                        style={d(300 + i * 60)}
                      >
                        <n.icon className={cn("size-3.5", n.active && "text-[var(--mk-accent)]")} /> {n.label}
                      </div>
                    ))}
                    <div className="mt-auto rounded-lg border border-[var(--mk-line)] p-2 text-[11px] text-muted">
                      <span className="font-medium text-fg">Bloom Café</span>
                      <br />
                      Sample workspace
                    </div>
                  </div>

                  {/* Main */}
                  <div className="min-w-0 space-y-3 p-3 sm:p-4 lg:p-5">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-[15px] font-semibold tracking-tight text-fg sm:text-base">Dashboard</p>
                        <p className="text-[11px] text-muted">Bloom Café (sample) · Last 30 days</p>
                      </div>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--mk-line)] bg-surface px-2.5 py-1 text-[11px] text-muted">
                        <RefreshCw className="size-3" /> Synced 5 min ago
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                      {KPIS.map((k, i) => (
                        <div key={k.label} className="mk-stagger rounded-xl border border-[var(--mk-line)] bg-surface p-3 transition-colors duration-300 hover:border-[var(--mk-line-strong)]" style={d(250 + i * 90)}>
                          <p className="text-[11px] font-medium text-muted">{k.label}</p>
                          <div className="mt-1 flex items-end justify-between gap-2">
                            <p className="text-[19px] leading-none font-semibold tracking-tight text-fg sm:text-[22px]">
                              <Count value={k.value} text={k.text} decimals={k.decimals} prefix={k.prefix} suffix={k.suffix} />
                            </p>
                            <span className="hidden sm:block">
                              <Spark values={k.spark} delay={600 + i * 120} />
                            </span>
                          </div>
                          <p className="mt-1.5 inline-flex rounded-full bg-success/12 px-1.5 py-0.5 text-[10.5px] font-semibold text-success">{k.delta}</p>
                        </div>
                      ))}
                    </div>

                    <div className="grid gap-2.5 lg:grid-cols-[1.55fr_1fr]">
                      <div className="mk-stagger rounded-xl border border-[var(--mk-line)] bg-surface p-3 sm:p-4" style={d(500)}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-[12.5px] font-semibold text-fg">Reach</p>
                          <div className="flex items-center gap-3 text-[11px] text-muted">
                            <span className="flex items-center gap-1.5">
                              <span className="h-0.5 w-3 rounded-full bg-[linear-gradient(90deg,#8b5cf6,#3b82f6)]" /> This period
                            </span>
                            <span className="flex items-center gap-1.5">
                              <span className="h-0 w-3 border-t border-dashed border-faint" /> Previous
                            </span>
                          </div>
                        </div>
                        <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 h-auto w-full overflow-visible">
                          <defs>
                            <linearGradient id="mk-dash-line" x1="0" x2="1" y1="0" y2="0">
                              <stop offset="0%" stopColor="#8b5cf6" />
                              <stop offset="55%" stopColor="#6366f1" />
                              <stop offset="100%" stopColor="#3b82f6" />
                            </linearGradient>
                            <linearGradient id="mk-dash-area" x1="0" x2="0" y1="0" y2="1">
                              <stop offset="0%" stopColor="#7c3aed" stopOpacity="0.28" />
                              <stop offset="100%" stopColor="#7c3aed" stopOpacity="0" />
                            </linearGradient>
                          </defs>
                          {[0.25, 0.5, 0.75].map((y) => (
                            <line key={y} x1="0" x2={W} y1={H * y} y2={H * y} stroke="var(--mk-line)" strokeDasharray="3 5" />
                          ))}
                          <path d={areaPath(main, H)} fill="url(#mk-dash-area)" className="mk-fade-in" style={d(1100)} />
                          <path d={smoothPath(prev)} fill="none" stroke="var(--color-faint)" strokeWidth="1.5" strokeDasharray="4 5" className="mk-fade-in" style={d(500)} />
                          <path d={smoothPath(main)} pathLength={1} fill="none" stroke="url(#mk-dash-line)" strokeWidth="2.75" strokeLinecap="round" className="mk-draw" style={d(600)} />
                          <g className="mk-fade-in" style={d(2400)}>
                            <circle cx={last[0]} cy={last[1]} r="10" fill="#6366f1" opacity="0.25" className="mk-pulse" />
                            <circle cx={last[0]} cy={last[1]} r="4.5" fill="#fff" stroke="#6366f1" strokeWidth="2.5" />
                          </g>
                        </svg>
                        <div className="mt-2 flex justify-between text-[10.5px] text-muted">
                          {["30 days ago", "3 weeks", "2 weeks", "1 week", "Today"].map((t) => (
                            <span key={t}>{t}</span>
                          ))}
                        </div>
                      </div>

                      <div className="mk-stagger rounded-xl border border-[var(--mk-line)] bg-surface p-3 sm:p-4" style={d(650)}>
                        <div className="flex items-center justify-between">
                          <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-fg">
                            <Lightbulb className="size-3.5 text-[var(--mk-accent)]" /> Next best actions
                          </p>
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--mk-line)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--mk-accent)]">
                            <Sparkles className="size-3" /> AI
                          </span>
                        </div>
                        <ul className="mt-3 space-y-2">
                          {ACTIONS.map((a, i) => (
                            <li key={a.title} className="mk-stagger flex gap-2.5 rounded-lg border border-[var(--mk-line)] bg-bg/60 px-2.5 py-2" style={d(1100 + i * 380)}>
                              <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", a.dot)} />
                              <span>
                                <span className="block text-[12px] font-medium text-fg">{a.title}</span>
                                <span className="block text-[11px] text-muted">{a.meta}</span>
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    <div className="hidden gap-2.5 sm:grid sm:grid-cols-2">
                      <div className="mk-stagger rounded-xl border border-[var(--mk-line)] bg-surface p-3 sm:p-4" style={d(800)}>
                        <div className="flex items-center justify-between">
                          <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-fg">
                            <Clock className="size-3.5 text-[var(--mk-accent)]" /> Best time to post
                          </p>
                          <span className="text-[11px] text-muted">Medium confidence</span>
                        </div>
                        <div className="mt-3 grid grid-cols-7 gap-1">
                          {DAYS.map((day, i) => (
                            <span key={i} className="text-center text-[10px] text-muted">
                              {day}
                            </span>
                          ))}
                          {HEAT.flatMap((row, r) =>
                            row.map((v, c) => {
                              const best = r === 2 && c === 3;
                              return (
                                <span
                                  key={`${r}-${c}`}
                                  className={cn("mk-stagger h-4 rounded-[4px]", best && "ring-2 ring-[var(--mk-accent)] ring-offset-1 ring-offset-surface")}
                                  style={{ ...d(900 + (r * 7 + c) * 28), background: `color-mix(in srgb, #6366f1 ${Math.round(v * 85)}%, transparent)` }}
                                />
                              );
                            }),
                          )}
                        </div>
                        <p className="mt-2.5 text-[11.5px] text-muted">
                          <span className="font-medium text-fg">Thursday, 6–9 PM</span> · 1.5× your median engagement
                        </p>
                      </div>
                      <div className="mk-stagger rounded-xl border border-[var(--mk-line)] bg-surface p-3 sm:p-4" style={d(950)}>
                        <div className="flex items-center justify-between">
                          <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-fg">
                            <CalendarDays className="size-3.5 text-[var(--mk-accent)]" /> Upcoming
                          </p>
                          <BarChart3 className="size-3.5 text-muted" />
                        </div>
                        <ul className="mt-3 space-y-2">
                          {UPCOMING.map(([p, t, when, status], i) => (
                            <li key={t} className="mk-stagger flex items-center gap-2.5 text-[12px]" style={d(1200 + i * 140)}>
                              <PlatformIcon platform={p} size="sm" />
                              <span className="min-w-0 flex-1 truncate text-fg-2">{t}</span>
                              <span className="hidden text-muted tabular lg:inline">{when}</span>
                              <span
                                className={cn(
                                  "rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
                                  status === "Scheduled" ? "bg-primary/15 text-[var(--mk-accent)]" : status === "Approved" ? "bg-info/15 text-info" : "bg-warning/15 text-warning",
                                )}
                              >
                                {status}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <figcaption className="mt-5 text-center text-xs text-muted" data-reveal="fade">
          Illustrative preview with sample data for a fictional business — not real customer results.
        </figcaption>
      </figure>
    </section>
  );
}
