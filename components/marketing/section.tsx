import * as React from "react";
import { ArrowRight, Plus } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function Section({ className, children, id }: { className?: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className={cn("mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24", className)}>
      {children}
    </section>
  );
}

export function SectionHeading({
  eyebrow,
  title,
  description,
  align = "center",
  size = "md",
}: {
  eyebrow?: string;
  title: string;
  description?: React.ReactNode;
  align?: "center" | "left";
  /** "sm" for sub-section headings that sit under a page hero, so they stay smaller than the H1. */
  size?: "md" | "sm";
}) {
  return (
    <div className={cn("max-w-2xl", align === "center" && "mx-auto text-center")}>
      {eyebrow && <p className="text-[13px] font-semibold tracking-wide text-primary uppercase">{eyebrow}</p>}
      <h2
        className={cn(
          "mt-2 font-semibold tracking-[-0.02em] text-balance text-fg",
          size === "sm" ? "text-2xl sm:text-[28px]" : "text-[26px] sm:text-[34px]",
          // Keep leading after the size classes: twMerge drops an earlier leading-* when a text-* size follows.
          "leading-tight",
        )}
      >
        {title}
      </h2>
      {description && <p className="mt-3 text-[15px] leading-relaxed text-muted">{description}</p>}
    </div>
  );
}

export function PageHero({ eyebrow, title, description, children }: { eyebrow?: string; title: string; description?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="relative overflow-hidden border-b border-border">
      <div className="pointer-events-none absolute inset-x-0 -top-40 mx-auto h-80 max-w-3xl rounded-full bg-primary/[0.06] blur-3xl" />
      <div className="relative mx-auto max-w-3xl px-4 py-14 text-center sm:px-6 sm:py-20">
        {eyebrow && <p className="text-sm font-medium text-primary">{eyebrow}</p>}
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-balance text-fg sm:text-4xl">{title}</h1>
        {description && <p className="mx-auto mt-4 max-w-2xl text-[15px] leading-relaxed text-pretty text-muted sm:text-base">{description}</p>}
        {children}
      </div>
    </div>
  );
}

const CTA_SECONDARY = { href: "/demo", label: "See a sample report" };

export function CtaBand({
  title = "See what's working on your accounts",
  description = "Start a 14-day trial. No card required. Connect an account, run an audit, and plan your first week of content.",
  secondary = CTA_SECONDARY,
  className,
}: {
  title?: string;
  description?: string;
  /** Second button; pass null to show only the trial CTA. */
  secondary?: { href: string; label: string } | null;
  /** Merged onto the wrapping Section, e.g. to add top space after a bordered band. */
  className?: string;
}) {
  return (
    <Section className={cn("pt-0 sm:pt-0", className)}>
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#4338ca] via-primary to-[#6d28d9] px-6 py-14 text-center shadow-[0_30px_80px_-30px_rgb(79_70_229/0.6)] sm:px-12 sm:py-16">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-30 [background-image:radial-gradient(circle_at_1px_1px,rgb(255_255_255/0.25)_1px,transparent_0)] [background-size:22px_22px] [mask-image:radial-gradient(ellipse_at_center,black,transparent_75%)]"
        />
        <div aria-hidden className="pointer-events-none absolute -top-24 left-1/2 h-56 w-[32rem] -translate-x-1/2 rounded-full bg-white/15 blur-3xl" />
        <div className="relative">
          <h2 className="text-2xl font-semibold tracking-[-0.02em] text-white sm:text-[34px]">{title}</h2>
          <p className="mx-auto mt-3 max-w-xl text-[15px] leading-relaxed text-white/80">{description}</p>
          <div className="mt-8 flex flex-col justify-center gap-2.5 sm:flex-row">
            {/* The global focus ring is primary, the same as the band, so use white here. */}
            <ButtonLink href="/sign-up" size="lg" className="bg-white text-primary shadow-lg hover:bg-white/90 focus-visible:outline-white">
              Start free trial <ArrowRight />
            </ButtonLink>
            {secondary && (
              <ButtonLink
                href={secondary.href}
                size="lg"
                variant="ghost"
                className="border border-white/30 text-white hover:bg-white/10 hover:text-white focus-visible:outline-white"
              >
                {secondary.label}
              </ButtonLink>
            )}
          </div>
        </div>
      </div>
    </Section>
  );
}

export function FaqList({ items }: { items: { q: string; a: React.ReactNode }[] }) {
  return (
    <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface shadow-[var(--shadow-card)]">
      {items.map((item) => (
        <details key={item.q} className="group px-5 py-4 transition-colors open:bg-subtle/40 [&_summary::-webkit-details-marker]:hidden">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15px] font-medium text-fg">
            {item.q}
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border bg-bg text-muted transition-all duration-200 group-open:rotate-45 group-open:border-primary/30 group-open:text-primary" aria-hidden>
              <Plus className="size-3.5" />
            </span>
          </summary>
          <div className="mt-3 text-sm leading-relaxed text-muted">{item.a}</div>
        </details>
      ))}
    </div>
  );
}

export function LegalNotice() {
  return (
    <p className="mb-8 rounded-lg border border-warning/25 bg-warning-soft px-4 py-3 text-sm text-warning">
      This is a template, not legal advice. Have it reviewed by qualified counsel before relying on it.
    </p>
  );
}
