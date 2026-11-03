import Link from "next/link";
import { ArrowLeft, Link2, Megaphone, MousePointerClick, IndianRupee, Users } from "lucide-react";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { requireWorkspace } from "@/lib/workspace";
import { getEntitlements } from "@/lib/billing/entitlements";
import { parseJson } from "@/lib/json";
import { buildUtmUrl, type UtmParams } from "@/lib/utm";
import { formatCurrency, formatDate, formatNumber } from "@/lib/utils";
import { PageHeader, EmptyState, Stat, Table, Th, Td } from "@/components/ui/misc";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { UpgradeCard } from "@/components/upgrade-card";
import { CopyButton } from "@/components/copy-button";
import { CampaignDialog, CampaignRowActions, LinkBuilderDialog, DeleteLinkButton } from "./client";

export const metadata = { title: "Campaigns & links" };

const STATUS_TONE = { planned: "neutral", active: "success", completed: "info", archived: "neutral" } as const;

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<{ c?: string; archived?: string }> }) {
  const ctx = await requireWorkspace("revenue.manage");
  const { c, archived } = await searchParams;
  const ent = await getEntitlements(ctx.workspace.id);
  const canCreate = ent.has("campaigns");
  const wsId = ctx.workspace.id;

  const campaigns = await db.campaign.findMany({
    where: { workspaceId: wsId, ...(archived ? {} : { status: { not: "archived" } }) },
    orderBy: { createdAt: "desc" },
    include: {
      trackedLinks: { select: { clickCount: true } },
      leads: { select: { status: true, valueAmount: true } },
    },
  });

  const selected = c ? await db.campaign.findFirst({ where: { id: c, workspaceId: wsId } }) : null;

  if (selected) {
    const [links, leads] = await Promise.all([
      db.trackedLink.findMany({ where: { workspaceId: wsId, campaignId: selected.id }, orderBy: { createdAt: "desc" } }),
      db.lead.findMany({ where: { workspaceId: wsId, campaignId: selected.id }, select: { status: true, valueAmount: true } }),
    ]);
    const clicks = links.reduce((s, l) => s + l.clickCount, 0);
    const revenue = leads.filter((l) => l.status === "won").reduce((s, l) => s + (l.valueAmount ?? 0), 0);
    return (
      <>
        <PageHeader
          eyebrow={
            <Link href="/app/campaigns" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-fg">
              <ArrowLeft className="size-3.5" /> All campaigns
            </Link>
          }
          title={selected.name}
          description={selected.description || `Objective: ${selected.objective}`}
          actions={
            <>
              <CampaignDialog campaign={serializeCampaign(selected)} />
              {canCreate && <LinkBuilderDialog campaigns={[{ id: selected.id, name: selected.name }]} defaultCampaignId={selected.id} appUrl={env.APP_URL} />}
            </>
          }
        />
        {!canCreate && <UpgradeCard feature="campaigns" />}
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Status" value={<Badge tone={STATUS_TONE[selected.status as keyof typeof STATUS_TONE] ?? "neutral"}>{cap(selected.status)}</Badge>} hint={`${formatDate(selected.startDate)} – ${formatDate(selected.endDate)}`} />
          <Stat label="Link clicks" value={formatNumber(clicks)} icon={MousePointerClick} tip="Clicks on this campaign's tracked short links. Bots and repeat clicks may be included." />
          <Stat label="Leads" value={formatNumber(leads.length)} icon={Users} tip="Leads attributed to this campaign (entered manually or via a tracked link)." />
          <Stat label="Won revenue" value={formatCurrency(revenue)} icon={IndianRupee} tip="Sum of value on leads marked Won. Entered by your team — not verified by a payment system." />
        </div>
        <Card>
          <CardHeader title="Tracked links" description="Use these short links in bios, captions and stories to measure clicks." />
          {links.length === 0 ? (
            <EmptyState icon={Link2} title="No tracked links yet" description="Create a link with UTM parameters so clicks show up here and in your web analytics." />
          ) : (
            <LinksTable links={links} appUrl={env.APP_URL} />
          )}
        </Card>
      </>
    );
  }

  const allLinks = await db.trackedLink.findMany({ where: { workspaceId: wsId, campaignId: null }, orderBy: { createdAt: "desc" } });

  return (
    <>
      <PageHeader
        title="Campaigns & links"
        description="Group posts and tracked links into campaigns, then see the clicks, leads and revenue they drive."
        actions={
          canCreate ? (
            <>
              <LinkBuilderDialog campaigns={campaigns.map((x) => ({ id: x.id, name: x.name }))} appUrl={env.APP_URL} variant="secondary" />
              <CampaignDialog />
            </>
          ) : null
        }
      />
      {!canCreate && <UpgradeCard feature="campaigns" />}
      <Card>
        <CardHeader
          title="Campaigns"
          action={
            <Link href={archived ? "/app/campaigns" : "/app/campaigns?archived=1"} className="text-[13px] font-medium text-primary hover:underline">
              {archived ? "Hide archived" : "Show archived"}
            </Link>
          }
        />
        {campaigns.length === 0 ? (
          <EmptyState
            icon={Megaphone}
            title="No campaigns yet"
            description="Create a campaign for a launch, offer or season. Then add tracked links and tag posts to it."
            action={canCreate ? <CampaignDialog /> : undefined}
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Campaign</Th>
                <Th>Status</Th>
                <Th>Dates</Th>
                <Th className="text-right">Clicks</Th>
                <Th className="text-right">Leads</Th>
                <Th className="text-right">Won revenue</Th>
                <Th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {campaigns.map((x) => {
                const clicks = x.trackedLinks.reduce((s, l) => s + l.clickCount, 0);
                const revenue = x.leads.filter((l) => l.status === "won").reduce((s, l) => s + (l.valueAmount ?? 0), 0);
                return (
                  <tr key={x.id} className="hover:bg-subtle/50">
                    <Td>
                      <Link href={`/app/campaigns?c=${x.id}`} className="font-medium text-fg hover:text-primary">
                        {x.name}
                      </Link>
                      <p className="text-xs text-muted">{cap(x.objective)}</p>
                    </Td>
                    <Td>
                      <Badge tone={STATUS_TONE[x.status as keyof typeof STATUS_TONE] ?? "neutral"}>{cap(x.status)}</Badge>
                    </Td>
                    <Td className="whitespace-nowrap text-xs">
                      {formatDate(x.startDate)} – {formatDate(x.endDate)}
                    </Td>
                    <Td className="text-right tabular">{formatNumber(clicks)}</Td>
                    <Td className="text-right tabular">{formatNumber(x.leads.length)}</Td>
                    <Td className="text-right tabular">{formatCurrency(revenue)}</Td>
                    <Td>
                      <CampaignRowActions campaign={serializeCampaign(x)} />
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>

      {allLinks.length > 0 && (
        <Card className="mt-6">
          <CardHeader title="Links without a campaign" />
          <LinksTable links={allLinks} appUrl={env.APP_URL} />
        </Card>
      )}
    </>
  );
}

function LinksTable({
  links,
  appUrl,
}: {
  links: { id: string; label: string; destinationUrl: string; trackingCode: string; utmParameters: string; clickCount: number; createdAt: Date }[];
  appUrl: string;
}) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Link</Th>
          <Th>Short URL</Th>
          <Th className="text-right">Clicks</Th>
          <Th>Created</Th>
          <Th className="w-10" />
        </tr>
      </thead>
      <tbody>
        {links.map((l) => {
          const utm = parseJson<Partial<UtmParams>>(l.utmParameters, {});
          let full = l.destinationUrl;
          try {
            full = buildUtmUrl(l.destinationUrl, utm);
          } catch {}
          const short = `${appUrl.replace(/\/$/, "")}/l/${l.trackingCode}`;
          return (
            <tr key={l.id}>
              <Td className="max-w-[280px]">
                <p className="font-medium text-fg">{l.label}</p>
                <p className="truncate text-xs text-muted" title={full}>
                  {full}
                </p>
              </Td>
              <Td>
                <div className="flex items-center gap-2">
                  <code className="rounded bg-subtle px-1.5 py-0.5 text-xs text-fg-2">/l/{l.trackingCode}</code>
                  <CopyButton value={short} />
                </div>
              </Td>
              <Td className="text-right tabular">{formatNumber(l.clickCount)}</Td>
              <Td className="whitespace-nowrap text-xs">{formatDate(l.createdAt)}</Td>
              <Td>
                <DeleteLinkButton id={l.id} label={l.label} />
              </Td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}

function serializeCampaign(c: { id: string; name: string; objective: string; description: string; startDate: Date | null; endDate: Date | null; status: string }) {
  return {
    id: c.id,
    name: c.name,
    objective: c.objective,
    description: c.description,
    startDate: c.startDate ? c.startDate.toISOString().slice(0, 10) : "",
    endDate: c.endDate ? c.endDate.toISOString().slice(0, 10) : "",
    status: c.status,
  };
}

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
