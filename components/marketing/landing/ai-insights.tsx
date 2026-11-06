import { BadgeCheck, ChartNoAxesColumn, Flag, Gauge, Quote, Sparkles } from "lucide-react";
import { SectionHeading, WIDE } from "@/components/marketing/section";
import { cn } from "@/lib/utils";

const d = (ms: number) => ({ "--d": `${ms}ms` }) as React.CSSProperties;

const PRINCIPLES = [
  { icon: ChartNoAxesColumn, title: "Evidence on every suggestion", text: "Each recommendation shows the posts, metrics and sample size behind it." },
  { icon: Gauge, title: "Confidence, not hype", text: "Low, medium or high confidence, with small samples called out instead of hidden." },
  { icon: Flag, title: "Claims checked before posting", text: "Drafts that mention offers, stats or promises your brand never stated are flagged." },
  { icon: Quote, title: "Your voice, your facts", text: "The AI never invents testimonials, statistics or prices. Placeholders mark what's missing." },
];

const RECS = [
  {
    title: "Post Reels on Thursday evenings",
    evidence: "Reels reached 2.1× your median reach (6 posts)",
    chips: [
      ["High priority", "bg-danger/12 text-danger"],
      ["Medium confidence", "bg-warning/12 text-warning"],
    ],
  },
  {
    title: "Add a booking link to your bio",
    evidence: "0 tracked clicks in 30 days; no link in profile",
    chips: [
      ["High priority", "bg-danger/12 text-danger"],
      ["Low effort", "bg-success/12 text-success"],
    ],
  },
  {
    title: "Reduce offer-only posts to 1 in 4",
    evidence: "Offer posts: 2.4% engagement vs 4.6% for others (11 vs 13 posts)",
    chips: [
      ["Medium priority", "bg-[var(--mk-line)] text-fg-2"],
      ["Medium confidence", "bg-warning/12 text-warning"],
    ],
  },
];

export function AiInsights() {
  return (
    <section className="relative overflow-hidden py-24 sm:py-32" data-live>
      <div aria-hidden className="mk-blob top-1/4 -left-56 h-[34rem] w-[40rem]" style={{ "--c": "var(--mk-glow-violet)" } as React.CSSProperties} />
      <div className={cn(WIDE, "relative grid items-center gap-14 lg:grid-cols-[1fr_1.1fr] lg:gap-20")}>
        <div>
          <SectionHeading
            align="left"
            eyebrow="AI that shows its work"
            title={
              <>
                Recommendations you can <span className="mk-gradient-text">verify</span>
              </>
            }
            description="RF Media's AI reads your own posts and results, then explains what to do next and why. No black box, no guaranteed-growth promises."
          />
          <ul className="mt-10 grid gap-5 sm:grid-cols-2">
            {PRINCIPLES.map((p, i) => (
              <li key={p.title} data-reveal style={d(i * 90)} className="flex gap-3.5">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[var(--mk-line)] text-[var(--mk-accent)] ring-1 ring-[var(--mk-line-strong)]">
                  <p.icon className="size-[18px]" />
                </span>
                <span>
                  <span className="block text-[15px] font-semibold text-fg">{p.title}</span>
                  <span className="mt-1 block text-sm leading-relaxed text-muted">{p.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        {/* AI panel */}
        <div data-reveal="right" data-anim className="relative">
          <div aria-hidden className="absolute -inset-6 rounded-[40px] bg-[radial-gradient(closest-side,var(--mk-glow-violet),transparent)] opacity-70" />
          <div className="relative rounded-[26px] border border-[var(--mk-glass-border)] bg-[var(--mk-panel)] p-2 shadow-[var(--mk-shadow-xl)]" aria-hidden>
            <div className="rounded-[20px] border border-[var(--mk-line)] bg-bg p-4 sm:p-5">
              <div className="flex items-center gap-3">
                <span className="relative flex size-10 items-center justify-center rounded-xl bg-brand-gradient text-white shadow-[0_0_30px_-6px_rgb(124_58_237/0.8)]">
                  <Sparkles className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-fg">RF Media AI</p>
                  <p className="truncate text-xs text-muted">Bloom Café · analysing the last 90 days</p>
                </div>
                <span className="rounded-full bg-warning/12 px-2 py-0.5 text-[10.5px] font-semibold text-warning">Sample</span>
              </div>
              {/* Analysis progress */}
              <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-[var(--mk-line)]">
                <div className="mk-grow-x mk-shimmer h-full w-full rounded-full bg-[linear-gradient(90deg,#8b5cf6,#6366f1,#3b82f6)]" style={{ ...d(200), transitionDuration: "1.6s" }} />
              </div>
              <div className="mt-2 flex justify-between text-[11px] text-muted">
                <span className="mk-stagger" style={d(300)}>
                  62 posts · 4 formats · 5 pillars
                </span>
                <span className="mk-stagger font-medium text-success" style={d(1700)}>
                  Analysis complete
                </span>
              </div>

              <ul className="mt-4 space-y-2.5">
                {RECS.map((r, i) => (
                  <li key={r.title} className="mk-stagger rounded-2xl border border-[var(--mk-line)] bg-surface p-3.5 transition-colors duration-300 hover:border-[var(--mk-line-strong)]" style={d(1900 + i * 450)}>
                    <div className="flex items-start gap-2.5">
                      <BadgeCheck className="mt-0.5 size-4 shrink-0 text-[var(--mk-accent)]" />
                      <div className="min-w-0">
                        <p className="text-[13.5px] font-semibold text-fg">{r.title}</p>
                        <p className="mt-0.5 text-[12px] text-muted">
                          <span className="font-medium text-fg-2">Evidence:</span> {r.evidence}
                        </p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {r.chips.map(([label, tone]) => (
                            <span key={label} className={cn("rounded-full px-2 py-0.5 text-[10.5px] font-semibold", tone)}>
                              {label}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  </li>
                ))}
                <li className="mk-stagger rounded-2xl border border-warning/30 bg-warning/[0.06] p-3.5" style={d(1900 + RECS.length * 450)}>
                  <p className="flex items-center gap-2 text-[13px] font-semibold text-warning">
                    <Flag className="size-4" /> Check this claim before posting
                  </p>
                  <p className="mt-1 text-[12px] leading-relaxed text-muted">
                    “Best in town” wasn&apos;t in your brief or brand profile. Remove it or confirm it&apos;s true.
                  </p>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
