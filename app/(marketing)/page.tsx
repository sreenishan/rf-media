import Link from "next/link";
import {
  ArrowRight,
  BriefcaseBusiness,
  CalendarDays,
  ChartLine,
  Check,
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
import { GENERAL_FAQ } from "@/components/marketing/content";
import { BRAND } from "@/lib/brand";

export const metadata = { title: { absolute: `${BRAND.name} — AI social media growth & revenue platform` } };

const features = [
  {
    icon: ClipboardCheck,
    title: "Account audit",
    text: "See profile gaps, posting consistency, format mix and outliers — each finding with the metrics behind it and what data was unavailable.",
  },
  {
    icon: ListChecks,
    title: "Growth action plan",
    text: "Prioritised, specific recommendations with evidence, effort and confidence. Accept, complete or dismiss them as you go.",
  },
  {
    icon: WandSparkles,
    title: "AI content studio",
    text: "Hooks, captions, scripts and hashtags in your brand voice. Edit everything, preview per platform, and get flagged when a claim needs checking.",
  },
  {
    icon: CalendarDays,
    title: "Calendar & publishing",
    text: "Month, week and list views, approvals, and scheduling through official integrations — with a reminder workflow where direct publishing isn't supported.",
  },
  {
    icon: ChartLine,
    title: "Analytics & best time",
    text: "Reach, engagement and follower trends with clear formulas, sources and sync times. Posting-time insights from your own data, with sample sizes.",
  },
  {
    icon: IndianRupee,
    title: "Campaigns, leads & revenue",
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
        <div className="pointer-events-none absolute inset-x-0 -top-48 mx-auto h-[28rem] max-w-4xl rounded-full bg-primary/[0.07] blur-3xl" />
        <div className="relative mx-auto max-w-6xl px-4 pt-16 pb-12 sm:px-6 sm:pt-24">
          <div className="mx-auto max-w-3xl text-center">
            <p className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-fg-2 shadow-[var(--shadow-card)]">
              <Sparkles className="size-3.5 text-primary" /> AI growth assistant for businesses and creators
            </p>
            <h1 className="mt-6 text-4xl font-semibold tracking-tight text-balance text-fg sm:text-5xl">
              Grow on social media with evidence, not guesswork
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-pretty text-muted sm:text-lg">{BRAND.statement}</p>
            <div className="mt-8 flex flex-col justify-center gap-2 sm:flex-row">
              <ButtonLink href="/sign-up" size="lg">
                Start free trial <ArrowRight />
              </ButtonLink>
              <ButtonLink href="/demo" size="lg" variant="secondary">
                See a sample report
              </ButtonLink>
            </div>
            <p className="mt-4 text-xs text-muted">14-day trial · No card required · Official platform integrations only</p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-2" aria-label="Supported platforms">
              {["instagram", "facebook", "linkedin", "youtube"].map((p) => (
                <PlatformIcon key={p} platform={p} />
              ))}
              <span className="ml-1 text-xs text-muted">More platforms planned</span>
            </div>
          </div>
          <div className="mt-14">
            <DashboardPreview />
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
            <div key={f.title} className="rounded-xl border border-border bg-surface p-6 shadow-[var(--shadow-card)]">
              <div className="flex size-10 items-center justify-center rounded-lg bg-primary-soft text-primary">
                <f.icon className="size-5" />
              </div>
              <h3 className="mt-4 text-[15px] font-semibold">{f.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{f.text}</p>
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
          <ol className="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-7">
            {loop.map((s, i) => (
              <li key={s.step} className="relative rounded-xl border border-border bg-bg p-4">
                <span className="flex size-7 items-center justify-center rounded-full bg-primary text-xs font-semibold text-white tabular">{i + 1}</span>
                <p className="mt-3 text-sm font-semibold">{s.step}</p>
                <p className="mt-1 text-[13px] leading-relaxed text-muted">{s.text}</p>
              </li>
            ))}
          </ol>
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
            <div key={b.title} className="rounded-xl border border-border bg-surface p-6 shadow-[var(--shadow-card)] sm:p-8">
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-lg bg-subtle text-fg-2 ring-1 ring-border">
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
        <div className="mt-6 flex items-start gap-3 rounded-xl border border-border bg-subtle px-5 py-4 text-sm text-fg-2">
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
