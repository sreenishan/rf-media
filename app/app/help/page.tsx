import Link from "next/link";
import { CheckCircle2, Circle, Mail, Keyboard, Plug, ChartLine, Send, IndianRupee } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { BRAND } from "@/lib/brand";
import { PageHeader, Kbd } from "@/components/ui/misc";
import { Card, CardHeader, CardBody } from "@/components/ui/card";
import { ButtonLink } from "@/components/ui/button";

export const metadata = { title: "Help & support" };

const GUIDES = [
  {
    icon: Plug,
    title: "Connecting accounts & permissions",
    body: [
      "We connect through each platform's official sign-in (OAuth). You approve the exact permissions on the platform's own screen — we never see your password.",
      "Each permission is listed with the reason we need it on the Social accounts page. Read-only analytics and publishing are separate where the platform allows.",
      "If a connection expires or is revoked, the account shows “Reconnect” and you'll get a notification. Disconnecting deletes the stored tokens.",
    ],
  },
  {
    icon: ChartLine,
    title: "How recommendations and best times are calculated",
    body: [
      "Best-time insights use your own posts: timestamps are converted to your workspace timezone, grouped by weekday and time window, and compared on engagement per reach.",
      "Windows need a minimum number of posts before we recommend them. Each recommendation shows its sample size and a confidence level; with too little data we say “not enough data yet” instead of guessing.",
      "Recommendations list the evidence behind them. They indicate an expected direction of impact, not a guarantee.",
    ],
  },
  {
    icon: Send,
    title: "Publishing and the reminder workflow",
    body: [
      "Where a platform's official API supports a format and the integration is verified, scheduled posts publish automatically and we store the platform's post ID and link.",
      "Otherwise the post uses the reminder workflow: at the scheduled time we notify you with the ready-to-copy caption and media so you can post it yourself, then mark it published.",
      "A post is only marked Published when the platform confirms it. Failed posts show the reason and a retry option; retries never create duplicates.",
    ],
  },
  {
    icon: IndianRupee,
    title: "Attribution limits",
    body: [
      "Clicks are counted on your tracked short links; leads and revenue are what your team records and links to a campaign or link.",
      "This is last-touch, click-based attribution. It shows which content is associated with results — not proof that a post caused a sale.",
      "Platform metrics (reach, impressions) are reported by each platform and defined slightly differently on each.",
    ],
  },
];

export default async function HelpPage() {
  const ctx = await requireWorkspace("view");
  const wsId = ctx.workspace.id;
  const [brand, accounts, audits, drafts, scheduled] = await Promise.all([
    db.brandProfile.findUnique({ where: { workspaceId: wsId }, select: { audienceDescription: true, productsServices: true } }),
    db.socialAccount.count({ where: { workspaceId: wsId, connectionStatus: "connected" } }),
    db.auditReport.count({ where: { workspaceId: wsId } }),
    db.contentItem.count({ where: { workspaceId: wsId } }),
    db.contentItem.count({ where: { workspaceId: wsId, status: { in: ["scheduled", "published"] } } }),
  ]);
  const steps = [
    { done: !!brand?.audienceDescription, label: "Complete your brand profile", href: "/app/brand" },
    { done: accounts > 0, label: "Connect a social account", href: "/app/accounts" },
    { done: audits > 0, label: "Run your first account audit", href: "/app/audit" },
    { done: drafts > 0, label: "Create a post in the AI studio", href: "/app/studio" },
    { done: scheduled > 0, label: "Schedule or publish a post", href: "/app/calendar" },
  ];
  const completed = steps.filter((s) => s.done).length;

  return (
    <>
      <PageHeader title="Help & support" description="Get set up, understand how the numbers work, or reach our team." />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Getting started" description={`${completed} of ${steps.length} steps complete`} />
          <CardBody>
            <ol className="space-y-1">
              {steps.map((s) => (
                <li key={s.label}>
                  <Link href={s.href} className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-subtle">
                    {s.done ? <CheckCircle2 className="size-4 text-success" /> : <Circle className="size-4 text-faint" />}
                    <span className={s.done ? "text-muted line-through" : "font-medium text-fg"}>{s.label}</span>
                  </Link>
                </li>
              ))}
            </ol>
          </CardBody>
        </Card>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Contact support" />
            <CardBody className="space-y-3">
              <p className="text-sm text-muted">Email us with your workspace name and what you were trying to do. We usually reply within one business day.</p>
              <ButtonLink href={`mailto:${BRAND.supportEmail}?subject=${encodeURIComponent(`Support: ${ctx.workspace.name}`)}`} variant="secondary">
                <Mail /> {BRAND.supportEmail}
              </ButtonLink>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Keyboard shortcut" action={<Keyboard className="size-4 text-faint" />} />
            <CardBody>
              <p className="text-sm text-muted">
                Press <Kbd>Ctrl</Kbd> <Kbd>K</Kbd> (or <Kbd>⌘</Kbd> <Kbd>K</Kbd> on Mac) anywhere to search pages, posts, campaigns and leads.
              </p>
            </CardBody>
          </Card>
        </div>
      </div>

      <h2 className="mt-10 mb-4 text-[15px] font-semibold">Guides</h2>
      <div className="grid gap-4 md:grid-cols-2">
        {GUIDES.map((g) => (
          <Card key={g.title}>
            <details className="group p-5">
              <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
                <span className="flex size-8 items-center justify-center rounded-lg bg-primary-soft text-primary">
                  <g.icon className="size-4" />
                </span>
                <span className="flex-1 text-sm font-semibold">{g.title}</span>
                <span className="text-xs text-muted group-open:hidden">Read</span>
              </summary>
              <div className="mt-4 space-y-2.5">
                {g.body.map((p) => (
                  <p key={p} className="text-sm leading-relaxed text-fg-2">
                    {p}
                  </p>
                ))}
              </div>
            </details>
          </Card>
        ))}
      </div>
    </>
  );
}
