import { CheckCircle2, CircleAlert, FlaskConical, Info, Lightbulb } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/misc";
import { ConfidenceBadge, EffortBadge, PlatformIcon, PriorityBadge } from "@/components/domain";
import { CtaBand, Section } from "@/components/marketing/section";
import { cn } from "@/lib/utils";

export const metadata = { title: "Sample report" };

// Everything on this page is illustrative data for a fictional business.
const components = [
  { name: "Profile completeness", score: 70, weight: 15, note: "Bio states the offer; no booking link in bio." },
  { name: "Posting consistency", score: 55, weight: 20, note: "11 posts in 30 days; three gaps longer than 5 days." },
  { name: "Engagement quality", score: 72, weight: 25, note: "Median engagement rate 3.9% across 24 posts." },
  { name: "Format mix", score: 60, weight: 15, note: "78% single images; 2 Reels in 90 days." },
  { name: "Content pillar balance", score: 64, weight: 15, note: "Offers make up 45% of posts." },
  { name: "Conversion path", score: 40, weight: 10, note: "No tracked link or clear call to action in 19 of 24 captions." },
];
const overall = Math.round(components.reduce((s, c) => s + (c.score * c.weight) / 100, 0));

const strengths = [
  { title: "Behind-the-scenes posts outperform", evidence: "6 posts · median engagement 5.8% vs 3.9% overall" },
  { title: "Consistent visual identity", evidence: "Brand colours appear in 20 of 24 recent posts" },
];

const opportunities = [
  { title: "Add a booking link and call to action to your bio", evidence: "Profile has no destination link; 0 tracked clicks in 30 days", priority: "High", effort: "Low", confidence: "High" },
  { title: "Test two Reels per week for four weeks", evidence: "Both Reels reached 2.1× the median reach of images (small sample: 2 posts)", priority: "Medium", effort: "Medium", confidence: "Low" },
  { title: "Reduce offer-only posts to about 1 in 4", evidence: "Offer posts: median engagement 2.4% vs 4.6% for other pillars (11 vs 13 posts)", priority: "Medium", effort: "Low", confidence: "Medium" },
];

const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// Same 12-hour labels as the in-app Best time page. Non-breaking spaces so narrow columns wrap only after the en dash.
const windows = ["6–9 am", "9 am–12 pm", "12–3 pm", "3–6 pm", "6–9 pm", "9 pm–12 am"];
// Thursday × 6–9 pm, the slot the callout recommends.
const recommended = { day: 3, window: 4 };
// Relative engagement index (1.0 = median), null = not enough posts.
const heat: (number | null)[][] = [
  [null, 0.8, 0.9, null, 1.1, null],
  [null, 0.9, 1.0, 0.8, 1.2, null],
  [0.7, 1.0, null, 0.9, 1.3, 0.9],
  [null, 1.1, 1.0, null, 1.5, 1.0],
  [null, 0.8, 0.9, 1.0, 1.2, null],
  [0.9, 1.3, 1.2, null, 1.1, null],
  [null, 1.2, 1.0, null, 0.9, null],
];

const plan = [
  ["Mon", "instagram", "Education", "Carousel", "3 mistakes when choosing a cake for a party"],
  ["Tue", "facebook", "Community", "Post", "Ask: what's your go-to weekend treat?"],
  ["Wed", "instagram", "Behind the scenes", "Reel", "6 AM: how our sourdough is made"],
  ["Thu", "instagram", "Product & services", "Reel", "Custom cake ordering, step by step"],
  ["Fri", "linkedin", "Behind the scenes", "Post", "We're hiring: morning baker"],
  ["Sat", "instagram", "Offers", "Post", "Weekend combo — [add real offer details]"],
  ["Sun", "facebook", "Customer proof", "Post", "[Share a real review, with permission]"],
];

function heatColor(v: number | null) {
  if (v === null) return "bg-subtle text-faint";
  if (v >= 1.4) return "bg-primary text-white";
  if (v >= 1.2) return "bg-primary/70 text-white";
  if (v >= 1.0) return "bg-primary/35 text-fg";
  return "bg-primary/12 text-fg-2";
}

export default function DemoPage() {
  return (
    <>
      <div className="border-b border-warning/25 bg-warning-soft">
        <div className="mx-auto flex max-w-6xl items-start gap-3 px-4 py-3 text-sm text-warning sm:px-6">
          <FlaskConical className="mt-0.5 size-4 shrink-0" />
          <p>
            <span className="font-medium">Sample report with illustrative data for a fictional business.</span> These numbers are not real customer
            results — they show what a report looks like.
          </p>
        </div>
      </div>

      <Section className="pt-10 sm:pt-14">
        <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-sm font-medium text-primary">Account audit · Sample</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Crumb & Co. Bakery</h1>
            <p className="mt-2 flex items-start gap-2 text-sm text-muted">
              <PlatformIcon platform="instagram" size="sm" /> @crumbandco.sample · Last 90 days · 24 posts analysed
            </p>
          </div>
          <Badge tone="warning">
            <FlaskConical className="size-3" /> Demo data
          </Badge>
        </div>

        {/* Score + components */}
        <div className="mt-8 grid gap-4 lg:grid-cols-[280px_1fr]">
          <div className="flex flex-col rounded-xl border border-border bg-surface p-6 text-center shadow-[var(--shadow-card)]">
            <p className="text-sm font-medium text-muted">Account health score</p>
            {/* Centres the ring in the remaining height when the card stretches beside the components (lg). */}
            <div className="flex flex-1 flex-col items-center justify-center">
              <div className="relative mx-auto mt-4 size-36">
                <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden>
                  <circle cx="60" cy="60" r="52" fill="none" stroke="var(--color-hover)" strokeWidth="10" />
                  <circle
                    cx="60"
                    cy="60"
                    r="52"
                    fill="none"
                    stroke="var(--color-primary)"
                    strokeWidth="10"
                    strokeLinecap="round"
                    strokeDasharray={`${(overall / 100) * 326.7} 326.7`}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-3xl font-semibold tabular">{overall}</span>
                  <span className="text-xs text-muted">out of 100</span>
                </div>
              </div>
              <p className="mt-4 text-xs leading-relaxed text-muted">
                A weighted summary of the score components — a starting point for discussion, not a definitive grade.
              </p>
            </div>
          </div>
          <div className="rounded-xl border border-border bg-surface p-5 shadow-[var(--shadow-card)]">
            <div className="flex items-center gap-1.5">
              <h2 className="text-[15px] font-semibold">Score components & methodology</h2>
            </div>
            <p className="mt-0.5 text-[13px] text-muted">Each component is scored 0–100 from available data and weighted. Weights are shown so you can judge for yourself.</p>
            <ul className="mt-4 space-y-3.5">
              {components.map((c) => (
                <li key={c.name}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="font-medium text-fg">{c.name}</span>
                    <span className="shrink-0 text-xs text-muted tabular">
                      {c.score}/100 · weight {c.weight}%
                    </span>
                  </div>
                  {/* Same score bands as the in-app audit. */}
                  <Progress
                    value={c.score}
                    tone={c.score >= 70 ? "success" : c.score >= 45 ? "warning" : "danger"}
                    label={`${c.name} score`}
                    valueText={`${c.score} out of 100`}
                    className="mt-1.5"
                  />
                  <p className="mt-1 text-xs text-muted">{c.note}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Strengths & opportunities */}
        <div className="mt-4 grid gap-4 lg:grid-cols-[1.5fr_1fr]">
          <div className="rounded-xl border border-border bg-surface p-5 shadow-[var(--shadow-card)]">
            <h2 className="text-[15px] font-semibold">Opportunities</h2>
            <ul className="mt-4 space-y-4">
              {opportunities.map((o) => (
                <li key={o.title} className="flex gap-3">
                  <Lightbulb className="mt-0.5 size-4 shrink-0 text-warning" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{o.title}</p>
                    <p className="mt-0.5 text-xs text-muted">Evidence: {o.evidence}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <PriorityBadge level={o.priority.toLowerCase()} />
                      <EffortBadge level={o.effort.toLowerCase()} />
                      <ConfidenceBadge level={o.confidence.toLowerCase()} />
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-xl border border-border bg-surface p-5 shadow-[var(--shadow-card)]">
            <h2 className="text-[15px] font-semibold">Strengths</h2>
            <ul className="mt-4 space-y-4">
              {strengths.map((s) => (
                <li key={s.title} className="flex gap-3">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                  <div>
                    <p className="text-sm font-medium">{s.title}</p>
                    <p className="mt-0.5 text-xs text-muted">Evidence: {s.evidence}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Best time heatmap */}
        <div className="mt-4 rounded-xl border border-border bg-surface p-5 shadow-[var(--shadow-card)]">
          <h2 className="text-[15px] font-semibold">Best time to post</h2>
          <p className="mt-0.5 text-[13px] text-muted">
            Engagement relative to your median (1.0×), by weekday and time window in Asia/Kolkata. Grey cells have fewer than 2 posts.
          </p>
          <div className="mt-4 overflow-x-auto scrollbar-thin">
            {/* Fits all six windows at phone width; the scroller is only a fallback. */}
            <table className="w-full table-fixed border-separate border-spacing-[3px] text-xs sm:min-w-[480px]">
              <thead>
                <tr>
                  <th className="w-9 sm:w-12" />
                  {windows.map((w) => (
                    <th key={w} scope="col" className="pb-1 align-bottom text-[11px] leading-tight font-medium text-muted sm:text-xs">
                      {w}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {days.map((d, di) => (
                  <tr key={d}>
                    <th scope="row" className="pr-1 text-left font-medium text-muted sm:pr-2">
                      {d}
                    </th>
                    {heat[di]!.map((v, wi) => {
                      const isRecommended = di === recommended.day && wi === recommended.window;
                      return (
                        <td
                          key={wi}
                          className={cn(
                            "h-8 rounded-md text-center text-[11px] font-medium tabular sm:h-9 sm:text-xs",
                            heatColor(v),
                            isRecommended && "ring-2 ring-fg ring-offset-1 ring-offset-surface",
                          )}
                        >
                          {v === null ? "—" : `${v.toFixed(1)}×`}
                          {isRecommended && <span className="sr-only"> (recommended)</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex items-start gap-2.5 rounded-lg bg-subtle px-4 py-3 text-sm text-fg-2">
            <Info className="mt-0.5 size-4 shrink-0 text-primary" />
            <p>
              <span className="font-medium text-fg">Recommended: Thursday 6–9 pm.</span> 4 posts in this window averaged 1.5× your median engagement.
              Alternative: Saturday 9 am–12 pm (3 posts, 1.3×). Confidence is medium because the sample is small — keep testing.
            </p>
          </div>
        </div>

        {/* 7-day plan */}
        <div className="mt-4 overflow-hidden rounded-xl border border-border bg-surface shadow-[var(--shadow-card)]">
          <div className="px-5 pt-4 pb-3">
            <h2 className="text-[15px] font-semibold">Suggested 7-day plan</h2>
            <p className="mt-0.5 text-[13px] text-muted">Built from the opportunities above. Bracketed items are placeholders to fill with real details.</p>
          </div>
          {/* Phones: stacked list so the topics (the actual post ideas) stay visible. */}
          <ul className="divide-y divide-border border-t border-border md:hidden">
            {plan.map(([day, platform, pillar, format, topic]) => (
              <li key={day} className="flex gap-3 px-5 py-3">
                <span className="w-9 shrink-0 pt-0.5 text-sm font-medium text-fg">{day}</span>
                <PlatformIcon platform={platform!} size="sm" className="mt-0.5" />
                <div className="min-w-0">
                  <p className="text-sm text-fg">{topic}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    {pillar} · {format}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto scrollbar-thin md:block">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="bg-subtle/60 text-left text-xs text-muted">
                  <th className="px-5 py-2.5 font-medium">Day</th>
                  <th className="px-4 py-2.5 font-medium">Platform</th>
                  <th className="px-4 py-2.5 font-medium">Pillar</th>
                  <th className="px-4 py-2.5 font-medium">Format</th>
                  <th className="px-5 py-2.5 font-medium">Topic</th>
                </tr>
              </thead>
              <tbody>
                {plan.map(([day, platform, pillar, format, topic]) => (
                  <tr key={day} className="border-t border-border">
                    <td className="px-5 py-3 font-medium">{day}</td>
                    <td className="px-4 py-3">
                      <PlatformIcon platform={platform!} size="sm" />
                    </td>
                    <td className="px-4 py-3 text-fg-2">{pillar}</td>
                    <td className="px-4 py-3 text-fg-2">{format}</td>
                    <td className="px-5 py-3 text-fg-2">{topic}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-border bg-surface p-5 text-sm shadow-[var(--shadow-card)]">
          <h2 className="text-[15px] font-semibold">Data coverage</h2>
          <ul className="mt-3 grid gap-2 text-fg-2 sm:grid-cols-2">
            <li className="flex gap-2"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> Post reach, likes, comments, saves (platform-reported)</li>
            <li className="flex gap-2"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> Follower count history (daily)</li>
            <li className="flex gap-2"><CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" /> Story metrics expire after 24 hours and weren't captured</li>
            <li className="flex gap-2"><CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" /> Audience demographics weren't available for this account</li>
          </ul>
        </div>
      </Section>

      <CtaBand
        title="Get this report for your own account"
        description="Connect an account during your free trial and we'll run the audit on your real data."
        secondary={{ href: "/pricing", label: "See plans & pricing" }}
      />
    </>
  );
}
