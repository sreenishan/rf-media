import Link from "next/link";
import { BookOpen, Mail, ShieldCheck } from "lucide-react";
import { PageHero, Section } from "@/components/marketing/section";
import { BRAND } from "@/lib/brand";
import { ContactForm } from "./form";

export const metadata = { title: "Contact & support" };

export default function ContactPage() {
  return (
    <>
      <PageHero eyebrow="Contact" title="Talk to us" description="Questions about the product, pricing or your data? Send a message and a person will reply." />
      <Section className="pt-12 sm:pt-16">
        <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
          <div className="rounded-xl border border-border bg-surface p-6 shadow-[var(--shadow-card)] sm:p-8">
            <ContactForm />
          </div>
          <div className="space-y-3">
            {[
              { icon: Mail, title: "Email", body: <a href={`mailto:${BRAND.supportEmail}`} className="font-medium text-primary hover:underline">{BRAND.supportEmail}</a> },
              { icon: BookOpen, title: "Already a customer?", body: <>Sign in and open <span className="font-medium text-fg">Help & support</span> for guides and in-app help. <Link href="/sign-in" className="font-medium text-primary hover:underline">Sign in</Link></> },
              { icon: ShieldCheck, title: "Privacy requests", body: <>For data export or deletion, choose “Privacy & data requests” as the topic. See our <Link href="/data-disclosures" className="font-medium text-primary hover:underline">data disclosures</Link>.</> },
            ].map((c) => (
              <div key={c.title} className="rounded-xl border border-border bg-surface p-5 shadow-[var(--shadow-card)]">
                <div className="flex items-center gap-2.5">
                  <c.icon className="size-4 text-primary" />
                  <p className="text-sm font-semibold">{c.title}</p>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-muted">{c.body}</p>
              </div>
            ))}
          </div>
        </div>
      </Section>
    </>
  );
}
