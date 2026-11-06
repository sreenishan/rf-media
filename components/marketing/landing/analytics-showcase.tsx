import { Clock, Download, FileText, Link2, Palette } from "lucide-react";
import { SectionHeading, WIDE } from "@/components/marketing/section";
import { days, heat, recommended, windows } from "@/components/marketing/sample-report";
import { cn } from "@/lib/utils";
import { MetricChart } from "./metric-chart";

const d = (ms: number) => ({ "--d": `${ms}ms` }) as React.CSSProperties;

function heatStyle(v: number | null): React.CSSProperties {
  if (v === null) return { background: "var(--mk-line)" };
  const strength = Math.max(0.12, Math.min(1, (v - 0.6) / 0.9));
  return { background: `color-mix(in srgb, #6366f1 ${Math.round(strength * 100)}%, transparent)` };
}

export function AnalyticsShowcase() {
  return (
    <section className="relative overflow-hidden border-y border-[var(--mk-line)] bg-surface/40 py-24 sm:py-32" data-live>
      <div aria-hidden className="mk-blob -right-48 top-10 h-[34rem] w-[40rem]" style={{ "--c": "var(--mk-glow-blue)" } as React.CSSProperties} />
      <div className={cn(WIDE, "relative")}>
        <SectionHeading
          eyebrow="Analytics & reporting"
          title="Numbers you can trust, reports you can share"
          description="Clear formulas, sources and sync times on every metric. Best times come from your own posts, with sample sizes, and reports export in a click."
        />

        <div className="mt-14 grid gap-4 lg:grid-cols-[1.45fr_1fr]">
          <div data-reveal data-anim className="mk-card rounded-3xl p-5 sm:p-7">
            <MetricChart />
            <p className="mt-4 text-[11.5px] text-muted">Sample data for a fictional business. Hover the chart to read daily values.</p>
          </div>

          <div className="grid gap-4">
            <div data-reveal data-anim className="mk-card rounded-3xl p-5 sm:p-6" style={d(120)}>
              <div className="flex items-center justify-between gap-3">
                <h3 className="flex items-center gap-2 text-[15px] font-semibold text-fg">
                  <Clock className="size-4 text-[var(--mk-accent)]" /> Best time to post
                </h3>
                <span className="rounded-full bg-[var(--mk-line)] px-2 py-0.5 text-[10.5px] font-semibold text-muted">24 posts</span>
              </div>
              <div className="mt-4 overflow-x-auto" aria-hidden>
                <div className="grid min-w-[300px] grid-cols-[auto_repeat(7,minmax(0,1fr))] gap-1">
                  <span />
                  {days.map((day) => (
                    <span key={day} className="text-center text-[10px] font-medium text-muted">
                      {day}
                    </span>
                  ))}
                  {windows.map((w, wi) => (
                    <div key={w} className="contents">
                      <span className="pr-1.5 text-right text-[9.5px] leading-5 whitespace-nowrap text-muted">{w}</span>
                      {days.map((_, di) => {
                        const v = heat[di]![wi]!;
                        const best = di === recommended.day && wi === recommended.window;
                        return (
                          <span key={di} className="relative">
                            <span className={cn("mk-stagger block h-5 rounded-[5px]", best && "ring-2 ring-[var(--mk-accent)]")} style={{ ...heatStyle(v), ...d(150 + (wi * 7 + di) * 22) }} />
                            {best && <span className="mk-pulse absolute inset-0 rounded-[5px] bg-[var(--mk-accent)]" style={d(1600)} />}
                          </span>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
              <p className="mt-3.5 text-[12.5px] text-muted">
                <span className="font-semibold text-fg">Thursday, 6–9 pm</span> · 1.5× your median engagement · medium confidence
              </p>
            </div>

            <div data-reveal data-anim className="mk-card mk-spot rounded-3xl p-5 sm:p-6" style={d(220)}>
              <h3 className="flex items-center gap-2 text-[15px] font-semibold text-fg">
                <FileText className="size-4 text-[var(--mk-accent)]" /> Shareable reports
              </h3>
              <div className="mt-4 flex gap-4" aria-hidden>
                <div className="relative w-28 shrink-0 rounded-xl border border-[var(--mk-line)] bg-bg p-2.5 shadow-[var(--mk-shadow-card)]">
                  <div className="h-1.5 w-12 rounded-full bg-brand-gradient" />
                  <div className="mt-2 space-y-1">
                    <div className="mk-grow-x h-1 w-full rounded-full bg-fg/12" style={d(300)} />
                    <div className="mk-grow-x h-1 w-4/5 rounded-full bg-fg/12" style={d(380)} />
                  </div>
                  <div className="mt-2.5 flex h-8 items-end gap-0.5">
                    {[40, 65, 50, 80, 70, 95].map((h, i) => (
                      <span key={i} className="mk-grow-y flex-1 rounded-t-[2px] bg-[#6366f1]/70" style={{ ...d(450 + i * 60), height: `${h}%` }} />
                    ))}
                  </div>
                </div>
                <ul className="min-w-0 space-y-2 text-[12.5px] text-fg-2">
                  {[
                    [Download, "PDF and CSV exports"],
                    [Palette, "White-label for agency clients"],
                    [Link2, "Weekly email digest"],
                  ].map(([Icon, t], i) => {
                    const I = Icon as typeof Download;
                    return (
                      <li key={t as string} className="mk-stagger flex items-center gap-2" style={d(400 + i * 140)}>
                        <I className="size-3.5 shrink-0 text-[var(--mk-accent)]" /> {t as string}
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
