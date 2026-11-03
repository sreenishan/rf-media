import { Stethoscope, Scissors, UtensilsCrossed, Dumbbell, ShoppingBag, GraduationCap, Mic, Briefcase, ArrowRight } from "lucide-react";
import { CtaBand, PageHero, Section } from "@/components/marketing/section";

export const metadata = { title: "Use cases" };

const cases = [
  {
    icon: Stethoscope,
    title: "Clinics & healthcare",
    need: "“How do I build trust without making claims I can't back up?”",
    workflow: [
      "Brand profile with compliance notes and words to avoid",
      "Education pillar: answer common patient questions",
      "AI drafts flag health claims for review before scheduling",
      "Tracked “Book an appointment” link per campaign",
    ],
  },
  {
    icon: Scissors,
    title: "Salons & beauty",
    need: "“What should I post this week, and when?”",
    workflow: [
      "Weekly plan mixing transformations, offers and team spotlights",
      "Before/after posts with real photos from your media library",
      "Best-time insights from your own Reels and posts",
      "Lead log for WhatsApp and DM bookings",
    ],
  },
  {
    icon: UtensilsCrossed,
    title: "Restaurants & cafés",
    need: "“Is posting actually bringing people in?”",
    workflow: [
      "Campaigns for new menus, festivals and weekend specials",
      "Short video scripts for kitchen and behind-the-scenes clips",
      "UTM links to your ordering or reservation page",
      "Monthly report: reach → clicks → orders logged",
    ],
  },
  {
    icon: Dumbbell,
    title: "Gyms & fitness studios",
    need: "“How do I turn followers into trial sign-ups?”",
    workflow: [
      "Audit checks your bio, call to action and link destination",
      "Pillars for workouts, member community and offers",
      "Approval flow so trainers draft and the owner signs off",
      "Track trial enquiries against each campaign",
    ],
  },
  {
    icon: ShoppingBag,
    title: "Retail & e-commerce",
    need: "“Which products and formats perform best?”",
    workflow: [
      "Compare carousel, Reel and single-image performance",
      "Repurpose a product launch across platforms",
      "Tracked links per product post",
      "Record sales value to see revenue by campaign",
    ],
  },
  {
    icon: GraduationCap,
    title: "Education & coaching",
    need: "“How do I stay consistent during admissions season?”",
    workflow: [
      "Seasonal plan with calendar gap warnings",
      "Carousel outlines and explainer scripts from one topic",
      "Multilingual drafts (English, Hindi, Tamil and more)",
      "Lead pipeline from enquiry to enrolment",
    ],
  },
  {
    icon: Mic,
    title: "Creators & personal brands",
    need: "“Why is my account not growing?”",
    workflow: [
      "Audit highlights outliers and your strongest topics",
      "Action plan with format and timing experiments",
      "Hook rewrites and partial regeneration in the studio",
      "Public benchmarks against creators in your niche",
    ],
  },
  {
    icon: Briefcase,
    title: "Freelancers & small agencies",
    need: "“Can I manage several clients from one dashboard?”",
    workflow: [
      "A separate workspace per client, switchable in one click",
      "Client role for approvals without editing access",
      "Shareable performance reports",
      "Audit log of who changed what",
    ],
  },
];

export default function UseCasesPage() {
  return (
    <>
      <PageHero
        eyebrow="Use cases"
        title="Made for small teams with big to-do lists"
        description="Here's how different businesses typically use the platform. Your results depend on your audience, content and effort — we help you see what's working."
      />
      <Section>
        <div className="grid gap-4 md:grid-cols-2">
          {cases.map((c) => (
            <div key={c.title} className="rounded-xl border border-border bg-surface p-6 shadow-[var(--shadow-card)]">
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-lg bg-primary-soft text-primary">
                  <c.icon className="size-5" />
                </div>
                <h2 className="text-base font-semibold">{c.title}</h2>
              </div>
              <p className="mt-4 text-sm text-fg-2 italic">{c.need}</p>
              <p className="mt-4 text-xs font-medium tracking-wide text-faint uppercase">Typical workflow</p>
              <ul className="mt-2 space-y-2">
                {c.workflow.map((w) => (
                  <li key={w} className="flex gap-2 text-sm text-muted">
                    <ArrowRight className="mt-0.5 size-3.5 shrink-0 text-primary" />
                    {w}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Section>
      <CtaBand />
    </>
  );
}
