import Link from "next/link";
import { ArrowRight, CheckCircle2, FlaskConical, Lightbulb } from "lucide-react";
import { PlatformIcon } from "@/components/domain";
import { SectionHeading, WIDE } from "@/components/marketing/section";
import { components, opportunities, overall, strengths } from "@/components/marketing/sample-report";
import { cn } from "@/lib/utils";

const d = (ms: number) => ({ "--d": `${ms}ms` }) as React.CSSProperties;
const band = (s: number) => (s >= 70 ? "bg-success" : s >= 45 ? "bg-warning" : "bg-danger");

const INCLUDED = [
  "A health score built from weighted, visible components",
  "Strengths and opportunities, each with its evidence",
  "Best time to post from your own engagement",
  "A 7-day content plan you can edit and schedule",
];

export function ReportPreview() {
  const full = 2 * Math.PI * 52;
  const top = opportunities[0]!;
  return (
    <section className="relative overflow-hidden py-24 sm:py-32" data-live>
      <div className={cn(WIDE, "grid items-center gap-14 lg:grid-cols-[1fr_1.15fr] lg:gap-20")}>
        <div>
          <SectionHeading
            align="left"
            eyebrow="Sample report"
            title="A report you can actually act on"
            description="Every finding comes with the numbers behind it, a confidence level and a clear next step. Share it with owners or clients as a PDF."
          />
          <ul className="mt-8 space-y-3">
            {INCLUDED.map((t, i) => (
              <li key={t} data-reveal style={d(i * 80)} className="flex gap-3 text-[15px] text-fg-2">
                <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-[var(--mk-accent)]" /> {t}
              </li>
            ))}
          </ul>
          <div className="mt-9" data-reveal style={d(300)}>
            <Link
              href="/demo"
              className="group mk-shine inline-flex h-12 items-center gap-2 rounded-full border border-[var(--mk-line-strong)] bg-[var(--mk-glass)] px-6 text-[15px] font-semibold text-fg backdrop-blur transition-colors hover:border-[var(--mk-accent)]"
            >
              Open the full sample report <ArrowRight className="mk-arrow size-4" />
            </Link>
          </div>
        </div>

        {/* The report "document" */}
        <div data-reveal="right" data-anim className="relative">
          <div aria-hidden className="absolute inset-x-6 -bottom-6 top-10 rounded-[32px] bg-[var(--mk-glow-indigo)] blur-3xl" />
          <div className="mk-float-slow">
            <div className="relative rounded-[26px] border border-[var(--mk-glass-border)] bg-[var(--mk-panel)] p-2 shadow-[var(--mk-shadow-xl)] lg:rotate-[1.5deg]" aria-hidden>
              <div className="rounded-[20px] border border-[var(--mk-line)] bg-bg p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-semibold tracking-[0.1em] text-[var(--mk-accent)] uppercase">Account audit</p>
                    <p className="mt-1 text-lg font-semibold tracking-tight text-fg">Crumb &amp; Co. Bakery</p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted">
                      <PlatformIcon platform="instagram" size="sm" /> Last 90 days · 24 posts
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-warning/12 px-2 py-0.5 text-[10.5px] font-semibold text-warning">
                    <FlaskConical className="size-3" /> Sample data
                  </span>
                </div>

                <div className="mt-5 grid gap-5 sm:grid-cols-[auto_1fr] sm:items-center">
                  <div className="relative mx-auto size-32">
                    <svg viewBox="0 0 120 120" className="size-full -rotate-90">
                      <defs>
                        <linearGradient id="mk-report-ring" x1="0" x2="1">
                          <stop offset="0%" stopColor="#8b5cf6" />
                          <stop offset="100%" stopColor="#3b82f6" />
                        </linearGradient>
                      </defs>
                      <circle cx="60" cy="60" r="52" fill="none" stroke="var(--mk-line)" strokeWidth="10" />
                      <circle
                        cx="60"
                        cy="60"
                        r="52"
                        fill="none"
                        stroke="url(#mk-report-ring)"
                        strokeWidth="10"
                        strokeLinecap="round"
                        className="mk-ring"
                        style={{ "--ring-full": full, "--ring-target": full * (1 - overall / 100), "--d": "300ms" } as React.CSSProperties}
                      />
                    </svg>
                    <span className="absolute inset-0 flex flex-col items-center justify-center">
                      <span className="text-3xl font-semibold text-fg tabular">{overall}</span>
                      <span className="text-[10.5px] text-muted">out of 100</span>
                    </span>
                  </div>
                  <ul className="space-y-2.5">
                    {components.slice(0, 4).map((c, i) => (
                      <li key={c.name}>
                        <div className="mb-1 flex justify-between gap-3 text-[11.5px]">
                          <span className="truncate font-medium text-fg-2">{c.name}</span>
                          <span className="shrink-0 text-muted tabular">
                            {c.score} · {c.weight}%
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[var(--mk-line)]">
                          <div className={cn("mk-grow-x h-full rounded-full", band(c.score))} style={{ ...d(450 + i * 140), width: `${c.score}%` }} />
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
                  <div className="mk-stagger rounded-xl border border-success/25 bg-success/[0.06] p-3" style={d(1100)}>
                    <p className="flex items-center gap-1.5 text-[12px] font-semibold text-success">
                      <CheckCircle2 className="size-3.5" /> Strength
                    </p>
                    <p className="mt-1 text-[12.5px] font-medium text-fg">{strengths[0]!.title}</p>
                    <p className="mt-0.5 text-[11px] text-muted">{strengths[0]!.evidence}</p>
                  </div>
                  <div className="mk-stagger rounded-xl border border-[var(--mk-line-strong)] bg-surface p-3" style={d(1300)}>
                    <p className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--mk-accent)]">
                      <Lightbulb className="size-3.5" /> Opportunity · {top.priority} priority
                    </p>
                    <p className="mt-1 text-[12.5px] font-medium text-fg">{top.title}</p>
                    <p className="mt-0.5 text-[11px] text-muted">{top.evidence}</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
