import * as React from "react";
import { ArrowRight } from "lucide-react";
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
}: {
  eyebrow?: string;
  title: string;
  description?: React.ReactNode;
  align?: "center" | "left";
}) {
  return (
    <div className={cn("max-w-2xl", align === "center" && "mx-auto text-center")}>
      {eyebrow && <p className="text-sm font-medium text-primary">{eyebrow}</p>}
      <h2 className="mt-2 text-2xl font-semibold tracking-tight text-fg sm:text-3xl">{title}</h2>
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
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-fg sm:text-4xl">{title}</h1>
        {description && <p className="mx-auto mt-4 max-w-2xl text-[15px] leading-relaxed text-muted sm:text-base">{description}</p>}
        {children}
      </div>
    </div>
  );
}

export function CtaBand({ title = "See what's working on your accounts", description = "Start a 14-day trial. No card required. Connect an account, run an audit, and plan your first week of content." }: { title?: string; description?: string }) {
  return (
    <Section className="pt-0 sm:pt-0">
      <div className="relative overflow-hidden rounded-2xl border border-border bg-surface px-6 py-12 text-center shadow-[var(--shadow-card)] sm:px-12">
        <div className="pointer-events-none absolute -bottom-32 left-1/2 h-64 w-[36rem] -translate-x-1/2 rounded-full bg-primary/[0.08] blur-3xl" />
        <div className="relative">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h2>
          <p className="mx-auto mt-3 max-w-xl text-[15px] text-muted">{description}</p>
          <div className="mt-7 flex flex-col justify-center gap-2 sm:flex-row">
            <ButtonLink href="/sign-up" size="lg">
              Start free trial <ArrowRight />
            </ButtonLink>
            <ButtonLink href="/demo" size="lg" variant="secondary">
              See a sample report
            </ButtonLink>
          </div>
        </div>
      </div>
    </Section>
  );
}

export function FaqList({ items }: { items: { q: string; a: React.ReactNode }[] }) {
  return (
    <div className="divide-y divide-border rounded-xl border border-border bg-surface shadow-[var(--shadow-card)]">
      {items.map((item) => (
        <details key={item.q} className="group px-5 py-4 [&_summary::-webkit-details-marker]:hidden">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15px] font-medium text-fg">
            {item.q}
            <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-border text-muted transition-transform group-open:rotate-45" aria-hidden>
              +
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
