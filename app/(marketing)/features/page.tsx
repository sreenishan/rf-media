import {
  Building2,
  CalendarDays,
  ChartLine,
  CheckCheck,
  ClipboardCheck,
  Clock,
  ImageIcon,
  IndianRupee,
  Layers,
  Link2,
  ListChecks,
  Plug,
  Radar,
  Send,
  Users,
  WandSparkles,
  FileText,
  Bell,
} from "lucide-react";
import { CtaBand, PageHero, Section, SectionHeading } from "@/components/marketing/section";
import { cn } from "@/lib/utils";

export const metadata = { title: "Features" };

const groups = [
  {
    title: "Understand",
    description: "Know where you stand and why.",
    items: [
      { icon: ClipboardCheck, title: "Account audit", text: "Profile completeness, bio and call to action, posting consistency, format mix, engagement trends and outliers. Each finding includes its evidence, priority, effort and confidence — plus a list of metrics we couldn't access." },
      { icon: ListChecks, title: "Growth action plan", text: "Specific recommendations like “add a booking link to your bio” or “test a carousel on your strongest pillar”, with the expected direction of impact (never a guarantee). Track each as new, accepted, completed or dismissed." },
      { icon: Radar, title: "Competitor & public insights", text: "Add public handles to compare visible posting cadence and themes. Only permitted public data is used, results are timestamped, and we never imply access to private analytics." },
    ],
  },
  {
    title: "Plan & create",
    description: "Consistent, on-brand content without the blank page.",
    items: [
      { icon: Building2, title: "Brand profile", text: "Audience, goals, tone, languages, products, offers, preferred calls to action, words to avoid and compliance notes — used as context for every AI suggestion." },
      { icon: Layers, title: "Content strategy", text: "Content pillars such as education, behind-the-scenes and offers, with weekly plans that flag calendar gaps and repeated ideas." },
      { icon: WandSparkles, title: "AI content studio", text: "Generate hooks, captions, short-video scripts, hashtags, CTAs and alt text. Regenerate just one part, edit freely, and see claims that need a human check flagged before you publish." },
      { icon: ImageIcon, title: "Media library", text: "Organise images and videos by folder and tag. Files are checked against platform size and format limits before you schedule." },
    ],
  },
  {
    title: "Publish",
    description: "Reliable scheduling with the right people in the loop.",
    items: [
      { icon: CalendarDays, title: "Content calendar", text: "Month, week and list views with filters by platform, account, campaign and status. Your workspace timezone is always shown." },
      { icon: CheckCheck, title: "Approvals", text: "Require sign-off before anything is scheduled. Approvers can approve or request changes with a note." },
      { icon: Send, title: "Publishing queue", text: "Durable, retry-safe publishing through official APIs. Failed posts show what went wrong and how to retry; posts are only marked published when the platform confirms." },
      { icon: Plug, title: "Official connections", text: "Instagram professional accounts, Facebook Pages, LinkedIn and YouTube via OAuth — no passwords. Unsupported formats use a reminder-and-export workflow instead." },
    ],
  },
  {
    title: "Measure & earn",
    description: "Connect social activity to business outcomes.",
    items: [
      { icon: ChartLine, title: "Analytics", text: "Reach, impressions, engagement rate, follower change, video views and clicks — with formulas, data sources and last-sync times. Compare formats and pillars." },
      { icon: Clock, title: "Best time to post", text: "Windows estimated from your own history, normalised to your timezone, with sample counts, confidence and a clear “not enough data yet” state." },
      { icon: Link2, title: "Campaigns & tracked links", text: "Build UTM-tagged short links per post or campaign, and see clicks without collecting personal data." },
      { icon: IndianRupee, title: "Leads & revenue", text: "Log enquiries and sales against campaigns and links to follow reach → clicks → leads → sales, with attribution caveats stated clearly." },
    ],
  },
  {
    title: "Report & collaborate",
    description: "Share results and work together with clear roles.",
    items: [
      { icon: FileText, title: "Reports", text: "Weekly and monthly performance reports you can export to CSV or print to PDF and share." },
      { icon: Users, title: "Teams & roles", text: "Owner, admin, editor, approver, analyst and client roles with workspace-level permissions and an audit log." },
      { icon: Bell, title: "Notifications", text: "In-app and email alerts for approvals, published or failed posts, reconnection needs, usage limits and billing." },
    ],
  },
];

export default function FeaturesPage() {
  return (
    <>
      <PageHero
        eyebrow="Features"
        title="One workspace for your whole social media workflow"
        description="Audit, plan, create, publish and measure — with AI assistance that respects your brand and shows its working."
      />
      {groups.map((g, gi) => (
        <div key={g.title} className={gi % 2 === 1 ? "border-y border-border bg-surface" : undefined}>
          <Section className="py-14 sm:py-20">
            <SectionHeading align="left" size="sm" eyebrow={`0${gi + 1}`} title={g.title} description={g.description} />
            {/* Four-item groups go four across so no row is left with a lone card. */}
            <div className={cn("mt-8 grid gap-4 sm:grid-cols-2", g.items.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3")}>
              {g.items.map((f) => (
                <div key={f.title} className="rounded-xl border border-border bg-surface p-5 shadow-[var(--shadow-card)]">
                  <f.icon className="size-5 text-primary" />
                  <h3 className="mt-3 text-[15px] font-semibold">{f.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted">{f.text}</p>
                </div>
              ))}
            </div>
          </Section>
        </div>
      ))}
      {/* When the last group is a bordered white band, the CTA needs its own top space. */}
      <CtaBand className={groups.length % 2 === 0 ? "pt-14 sm:pt-20" : undefined} />
    </>
  );
}
