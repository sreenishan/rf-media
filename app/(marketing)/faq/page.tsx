import Link from "next/link";
import { CtaBand, FaqList, PageHero, Section } from "@/components/marketing/section";
import { BILLING_FAQ, GENERAL_FAQ } from "@/components/marketing/content";

export const metadata = { title: "FAQ" };

export default function FaqPage() {
  return (
    <>
      <PageHero
        eyebrow="FAQ"
        title="Frequently asked questions"
        description={
          <>
            Still have a question?{" "}
            <Link href="/contact" className="font-medium text-primary hover:underline">
              Get in touch
            </Link>
            .
          </>
        }
      />
      <Section className="max-w-3xl space-y-12">
        <div>
          <h2 className="mb-4 text-lg font-semibold">Product</h2>
          <FaqList items={GENERAL_FAQ} />
        </div>
        <div>
          <h2 className="mb-4 text-lg font-semibold">Billing</h2>
          <FaqList items={BILLING_FAQ} />
        </div>
      </Section>
      <CtaBand />
    </>
  );
}
