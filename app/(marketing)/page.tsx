import Link from "next/link";
import { ArrowRight, MessageCircle } from "lucide-react";
import { Accordion } from "@/components/marketing/accordion";
import { PricingCards } from "@/components/marketing/pricing-cards";
import { CtaBand, SectionHeading, WIDE } from "@/components/marketing/section";
import { GENERAL_FAQ } from "@/components/marketing/content";
import { Intro } from "@/components/marketing/landing/intro";
import { Hero } from "@/components/marketing/landing/hero";
import { DashboardShowcase } from "@/components/marketing/landing/dashboard-showcase";
import { Integrations } from "@/components/marketing/landing/integrations";
import { Features } from "@/components/marketing/landing/features";
import { HowItWorks } from "@/components/marketing/landing/how-it-works";
import { AiInsights } from "@/components/marketing/landing/ai-insights";
import { AnalyticsShowcase } from "@/components/marketing/landing/analytics-showcase";
import { UseCases } from "@/components/marketing/landing/use-cases";
import { ReportPreview } from "@/components/marketing/landing/report-preview";
import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils";

export const metadata = { title: { absolute: `${BRAND.name} — AI social media growth & revenue platform` } };

export default function LandingPage() {
  return (
    <>
      <Intro />
      <Hero />
      <DashboardShowcase />
      <div className={cn(WIDE)}>
        <div className="mk-hairline" />
      </div>
      <Integrations />
      <Features />
      <HowItWorks />
      <AiInsights />
      <AnalyticsShowcase />

      {/* Use cases */}
      <section className={cn(WIDE, "py-24 sm:py-32")} id="use-cases">
        <SectionHeading eyebrow="Built for how you work" title="For businesses, agencies and creators" description="The same evidence-first workflow, shaped around how each of you grows." />
        <div className="mt-12">
          <UseCases />
        </div>
      </section>

      <div className="relative border-y border-[var(--mk-line)] bg-surface/40">
        <ReportPreview />
      </div>

      {/* Pricing */}
      <section id="pricing" className="relative scroll-mt-20 overflow-hidden py-24 sm:py-32" data-live>
        <div aria-hidden className="mk-blob top-40 left-1/2 h-[30rem] w-[min(60rem,140vw)] -translate-x-1/2" style={{ "--c": "var(--mk-glow-violet)" } as React.CSSProperties} />
        <div className={cn(WIDE, "relative")}>
          <SectionHeading eyebrow="Pricing" title="Simple plans that grow with you" description="Start with a 14-day free trial of every feature. Upgrade when you're ready." />
          <div className="mt-12">
            <PricingCards />
          </div>
          <div className="mt-6 text-center" data-reveal>
            <Link href="/pricing" className="group inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--mk-accent)]">
              Compare plans in detail <ArrowRight className="mk-arrow size-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className={cn(WIDE, "border-t border-[var(--mk-line)] py-24 sm:py-32")} id="faq">
        <div className="grid gap-12 lg:grid-cols-[1fr_1.6fr] lg:gap-16">
          <div>
            <SectionHeading align="left" eyebrow="FAQ" title="Questions, answered honestly" description="The short version: official integrations, your data stays yours, and no promises we can't keep." />
            <div className="mk-card mk-spot mt-8 rounded-3xl p-5" data-reveal>
              <p className="flex items-center gap-2 text-[15px] font-semibold text-fg">
                <MessageCircle className="size-4 text-[var(--mk-accent)]" /> Still have a question?
              </p>
              <p className="mt-1.5 text-sm text-muted">Send us a message and a person from our team will get back to you.</p>
              <Link href="/contact" className="group mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--mk-accent)]">
                Contact us <ArrowRight className="mk-arrow size-4" />
              </Link>
            </div>
          </div>
          <div data-reveal>
            <Accordion items={GENERAL_FAQ} />
          </div>
        </div>
      </section>

      <CtaBand />
    </>
  );
}
