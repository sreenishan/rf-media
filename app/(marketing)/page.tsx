import Link from "next/link";
import {
  ArrowRight,
  BriefcaseBusiness,
  CalendarDays,
  ChartLine,
  Check,
  RefreshCw,
  ClipboardCheck,
  IndianRupee,
  ListChecks,
  ShieldCheck,
  Sparkles,
  UserRound,
  WandSparkles,
} from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { PlatformIcon } from "@/components/domain";
import { DashboardPreview } from "@/components/marketing/dashboard-preview";
import { PricingCards } from "@/components/marketing/pricing-cards";
import { CtaBand, FaqList, Section, SectionHeading } from "@/components/marketing/section";
import { AnalyticsVisual, AuditVisual, CalendarVisual, FunnelVisual, PlanVisual, StudioVisual } from "@/components/marketing/feature-visuals";
import { GENERAL_FAQ } from "@/components/marketing/content";
import { BRAND } from "@/lib/brand";

export const metadata = { title: { absolute: `${BRAND.name} — AI social media growth & revenue platform` } };

const features = [
  {
    icon: ClipboardCheck,
    title: "Account audit",
    visual: AuditVisual,
    text: "See profile gaps, posting consistency, format mix and outliers — each finding with the metrics behind it and what data was unavailable.",
  },
  {
    icon: ListChecks,
    title: "Growth action plan",
    visual: PlanVisual,
    text: "Prioritised, specific recommendations with evidence, effort and confidence. Accept, complete or dismiss them as you go.",
  },
  {
    icon: WandSparkles,
    title: "AI content studio",
    visual: StudioVisual,
    text: "Hooks, captions, scripts and hashtags in your brand voice. Edit everything, preview per platform, and get flagged when a claim needs checking.",
  },
  {
    icon: CalendarDays,
    title: "Calendar & publishing",
    visual: CalendarVisual,
    text: "Month, week and list views, approvals, and scheduling through official integrations — with a reminder workflow where direct publishing isn't supported.",
  },
  {
    icon: ChartLine,
    title: "Analytics & best time",
    visual: AnalyticsVisual,
    text: "Reach, engagement and follower trends with clear formulas, sources and sync times. Posting-time insights from your own data, with sample sizes.",
  },
  {
    icon: IndianRupee,
    title: "Campaigns, leads & revenue",
    visual: FunnelVisual,
    text: "UTM links, click tracking and a simple lead log, so you can follow reach → clicks → leads → sales — with honest attribution caveats.",
  },
];

const loop = [
  { step: "Audit", text: "Understand where each account stands today." },
  { step: "Strategy", text: "Choose content pillars that fit your goals." },
  { step: "Create", text: "Draft on-brand posts with AI, then edit." },
  { step: "Schedule", text: "Approve and queue posts for the right time." },
  { step: "Measure", text: "Track performance from official data." },
  { step: "Recommend", text: "Get evidence-based next steps." },
  { step: "Improve", text: "Apply what works and repeat weekly." },
];

export default function LandingPage() {
  return (
    <>
      {/* Hero */}
      <div className="relative overflow-hidden">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 [background-image:radial-gradient(circle_at_1px_1px,rgb(24_24_27/0.07)_1px,transparent_0)] [background-size:22px_22px] [mask-image:radial-gradient(ellipse_70%_55%_at_50%_0%,black,transparent)]"
        />
        <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-56 mx-auto h-[30rem] max-w-4xl rounded-full bg-primary/[0.09] blur-3xl" />
        <div className="relative mx-auto max-w-6xl px-4 pt-16 pb-14 sm:px-6 sm:pt-24">
          <div className="mx-auto max-w-3xl text-center">
            <p className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface/90 px-3 py-1 text-xs font-medium text-fg-2 shadow-[var(--shadow-card)] backdrop-blur">
              <Sparkles className="size-3.5 text-primary" /> AI growth assistant for businesses and creators
            </p>
            <h1 className="mt-6 text-[40px] leading-[1.08] font-semibold tracking-[-0.03em] text-balance text-fg sm:text-[56px]">
              Grow on social media with{" "}
              <span className="bg-gradient-to-r from-primary to-[#7c3aed] bg-clip-text text-transparent">evidence</span>, not guesswork
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-pretty text-muted sm:text-lg">{BRAND.statement}</p>
            <div className="mt-8 flex flex-col justify-center gap-2.5 sm:flex-row">
              <ButtonLink href="/sign-up" size="lg" className="shadow-[0_8px_24px_-8px_rgb(79_70_229/0.55)]">
                Start free trial <ArrowRight />
              </ButtonLink>
              <ButtonLink href="/demo" size="lg" variant="secondary">
                See a sample report
              </ButtonLink>
            </div>
            <ul className="mt-5 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[13px] text-muted">
              {["14-day free trial", "No card required", "Official platform integrations only"].map((t) => (
                <li key={t} className="flex items-center gap-1.5">
                  <Check className="size-3.5 text-success" /> {t}
                </li>
              ))}
            </ul>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-2" aria-label="Supported platforms">
              <span className="mr-1 text-xs font-medium tracking-wide text-muted uppercase">Works with</span>
              {["instagram", "facebook", "linkedin", "youtube"].map((p) => (
                <PlatformIcon key={p} platform={p} />
              ))}
              <span className="ml-1 text-xs text-muted">+ more planned</span>
            </div>
          </div>
          <div className="relative mt-14">
            <div aria-hidden className="pointer-events-none absolute -inset-x-8 -top-8 bottom-1/2 rounded-[2rem] bg-gradient-to-b from-primary/10 to-transparent blur-2xl" />
            {/* Positioned so the mock paints above the glow; the preview brings its own single bezel. */}
            <div className="relative">
              <DashboardPreview />
            </div>
          </div>
        </div>
      </div>

      {/* Features */}
      <Section id="features">
        <SectionHeading
          eyebrow="Everything in one place"
          title="From “what should I post?” to measurable results"
          description="Six connected tools that cover the whole workflow — not just caption generation."
        />
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((f) => (
            <div
              key={f.title}
              className="group flex flex-col rounded-2xl border border-border bg-surface p-6 shadow-[var(--shadow-card)] transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/25 hover:shadow-[var(--shadow-pop)]"
            >
              <div className="flex size-10 items-center justify-center rounded-xl bg-gradient-to-br from-primary-soft to-surface text-primary ring-1 ring-primary/10">
                <f.icon className="size-5" />
              </div>
              <h3 className="mt-4 text-[15px] font-semibold">{f.title}</h3>
              <p className="mt-1.5 flex-1 text-sm leading-relaxed text-muted">{f.text}</p>
              <f.visual />
            </div>
          ))}
        </div>
        <div className="mt-8 text-center">
          <Link href="/features" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
            Explore all features <ArrowRight className="size-4" />
          </Link>
        </div>
      </Section>

      {/* Workflow */}
      <div className="border-y border-border bg-surface">
        <Section>
          <SectionHeading
            eyebrow="How it works"
            title="A weekly loop that keeps improving"
            description="Each cycle uses your latest results to shape the next week's plan."
          />
          <ol className="relative mt-14 grid gap-x-4 gap-y-8 sm:grid-cols-2 lg:grid-cols-7">
            <span aria-hidden className="absolute top-4 right-[7%] left-[7%] hidden h-px bg-gradient-to-r from-primary/10 via-primary/40 to-primary/10 lg:block" />
            {loop.map((s, i) => (
              <li key={s.step} className="relative flex gap-3 lg:flex-col lg:items-center lg:gap-0 lg:text-center">
                <span className="relative flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-white shadow-[0_0_0_5px_var(--color-surface)] tabular">
                  {i + 1}
                </span>
                <div className="lg:mt-4">
                  <p className="text-sm font-semibold">{s.step}</p>
                  <p className="mt-1 text-[13px] leading-relaxed text-muted">{s.text}</p>
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-10 text-center text-[13px] text-muted">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-bg px-3 py-1">
              <RefreshCw className="size-3.5 text-primary" /> Repeats every week, using your latest results
            </span>
          </p>
        </Section>
      </div>

      {/* Benefits */}
      <Section>
        <SectionHeading eyebrow="Built for how you work" title="For businesses and creators alike" />
        <div className="mt-12 grid gap-4 lg:grid-cols-2">
          {[
            {
              icon: BriefcaseBusiness,
              title: "For businesses",
              points: [
                "Turn followers into enquiries with tracked links and a lead log",
                "Keep posting consistently without hiring a full team",
                "Approvals so nothing goes out without sign-off",
                "Reports you can share with owners or clients",
              ],
            },
            {
              icon: UserRound,
              title: "For creators",
              points: [
                "Find the formats and topics your audience responds to",
                "Plan a week of ideas around your content pillars",
                "Repurpose one idea across platforms in minutes",
                "Post when your own audience is most active",
              ],
            },
          ].map((b) => (
            <div key={b.title} className="rounded-2xl border border-border bg-surface p-6 shadow-[var(--shadow-card)] sm:p-8">
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-xl bg-gradient-to-br from-primary-soft to-surface text-primary ring-1 ring-primary/10">
                  <b.icon className="size-5" />
                </div>
                <h3 className="text-lg font-semibold">{b.title}</h3>
              </div>
              <ul className="mt-5 space-y-3">
                {b.points.map((p) => (
                  <li key={p} className="flex gap-2.5 text-sm text-fg-2">
                    <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                    {p}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-6 flex items-start gap-3 rounded-2xl border border-success/20 bg-success-soft/60 px-5 py-4 text-sm text-fg-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" />
          <p>
            <span className="font-medium text-fg">Trustworthy by design.</span> Official APIs only, no passwords stored, every recommendation shows its
            evidence and confidence, and demo data is always labelled. We never promise followers, virality or sales.
          </p>
        </div>
      </Section>

      {/* Pricing */}
      <div className="border-y border-border bg-surface">
        <Section id="pricing">
          <SectionHeading eyebrow="Pricing" title="Simple plans that grow with you" description="Start with a free trial. Upgrade when you're ready." />
          <div className="mt-10">
            <PricingCards />
          </div>
          <div className="mt-6 text-center">
            <Link href="/pricing" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
              Compare plans in detail <ArrowRight className="size-4" />
            </Link>
          </div>
        </Section>
      </div>

      {/* FAQ */}
      <Section>
        <div className="grid gap-10 lg:grid-cols-[1fr_1.6fr]">
          <SectionHeading
            align="left"
            eyebrow="FAQ"
            title="Questions, answered honestly"
            description={
              <>
                Can't find what you need?{" "}
                <Link href="/contact" className="font-medium text-primary hover:underline">
                  Contact us
                </Link>
                .
              </>
            }
          />
          <FaqList items={GENERAL_FAQ.slice(0, 6)} />
        </div>
      </Section>

      <CtaBand />
    </>
  );
}
