import Link from "next/link";
import { ArrowLeft, Link2, Megaphone, MousePointerClick, IndianRupee, Users, Wallet, TrendingUp, UserPlus } from "lucide-react";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { requireWorkspace } from "@/lib/workspace";
import { getEntitlements } from "@/lib/billing/entitlements";
import { parseJson } from "@/lib/json";
import { buildUtmUrl, type UtmParams } from "@/lib/utm";
import { campaignRoi, formatRoi, ROI_FORMULA } from "@/lib/roi";
import { cn, formatCurrency, formatDate, formatNumber } from "@/lib/utils";
import { PageHeader, EmptyState, Stat, Table, Th, Td } from "@/components/ui/misc";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { TrialFeatureNote, UpgradeCard } from "@/components/upgrade-card";
import { CopyButton } from "@/components/copy-button";
import { CampaignDialog, CampaignRowActions, LinkBuilderDialog, DeleteLinkButton } from "./client";
import { conversion, totalConversion, CLICK_TO_LEAD_FORMULA } from "@/lib/conversion";
import { ConversionTable, type ConversionTableRow } from "@/components/conversion-table";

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
      db.lead.findMany({ where: { workspaceId: wsId, campaignId: selected.id }, select: { status: true, valueAmount: true, trackedLinkId: true } }),
    ]);
    const clicks = links.reduce((s, l) => s + l.clickCount, 0);
    const revenue = leads.filter((l) => l.status === "won").reduce((s, l) => s + (l.valueAmount ?? 0), 0);
    const roi = campaignRoi({ spend: selected.spendAmount, revenue, leads: leads.length });
    const wonCount = leads.filter((l) => l.status === "won").length;
    const conv = conversion({ clicks, leads: leads.length, won: wonCount, revenue });
    // Per tracked link: its own clicks and the leads attributed to it (all time).
    const linkRows: ConversionTableRow[] = links.map((l) => {
      const mine = leads.filter((x) => x.trackedLinkId === l.id);
      const wonMine = mine.filter((x) => x.status === "won");
      return {
        ...conversion({ clicks: l.clickCount, leads: mine.length, won: wonMine.length, revenue: wonMine.reduce((s, x) => s + (x.valueAmount ?? 0), 0) }),
        key: l.id,
        label: l.label,
      };
    });
    const unlinkedLeads = leads.filter((x) => !x.trackedLinkId).length;
    return (
      <>
        <PageHeader
          eyebrow={
            <Link href="/app/campaigns" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-fg">
              <ArrowLeft className="size-3.5" /> All campaigns
            </Link>
          }
          title={selected.name}
          description={
            <>
              {selected.description}
              {/* Spans only: PageHeader renders the description inside a <p>. */}
              <span className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]", selected.description && "mt-2")}>
                <Badge tone={STATUS_TONE[selected.status as keyof typeof STATUS_TONE] ?? "neutral"}>{cap(selected.status)}</Badge>
                <span aria-hidden className="text-faint">
                  ·
                </span>
                <span>Objective: {cap(selected.objective)}</span>
                <span aria-hidden className="text-faint">
                  ·
                </span>
                <span>{dateRange(selected.startDate, selected.endDate)}</span>
              </span>
            </>
          }
          actions={
            <>
              <CampaignDialog campaign={serializeCampaign(selected)} />
              {canCreate && <LinkBuilderDialog campaigns={[{ id: selected.id, name: selected.name }]} defaultCampaignId={selected.id} appUrl={env.APP_URL} />}
            </>
          }
        />
        {!canCreate && <UpgradeCard feature="campaigns" />}
      {canCreate && ent.status === "trialing" && <TrialFeatureNote feature="campaigns" trialPlanId={ent.plan.id} />}
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Stat label="Link clicks" value={formatNumber(clicks)} icon={MousePointerClick} tip="Clicks on this campaign's tracked short links. Bots and repeat clicks may be included." />
          <Stat
            label="Leads"
            value={formatNumber(leads.length)}
            icon={Users}
            hint={conv.clickToLead.value !== null ? `${conv.clickToLead.display} of link clicks` : undefined}
            tip={`Leads attributed to this campaign (entered manually or via a tracked link). Click → lead: ${CLICK_TO_LEAD_FORMULA}`}
          />
          <Stat
            label="Won revenue"
            value={formatCurrency(revenue)}
            icon={IndianRupee}
            hint={conv.leadToWon.value !== null ? `${formatNumber(wonCount)} won · ${conv.leadToWon.display} of leads` : undefined}
            tip="Sum of value on leads marked Won. Entered by your team — not verified by a payment system."
          />
          <Stat
            label="Spend"
            value={formatCurrency(selected.spendAmount)}
            icon={Wallet}
            hint={selected.spendAmount === null ? "Not entered" : undefined}
            tip="Campaign cost entered by your team (ad spend, design, printing…). Edit the campaign to change it."
          />
          <Stat
            label="ROI"
            value={formatRoi(roi.roi)}
            icon={TrendingUp}
            hint={roi.roi === null ? "Add spend to calculate" : roi.revenuePerRupee !== null ? `₹${roi.revenuePerRupee.toFixed(2)} back per ₹1 spent` : undefined}
            tip={ROI_FORMULA}
          />
          <Stat
            label="Cost per lead"
            value={formatCurrency(roi.costPerLead)}
            icon={UserPlus}
            hint={roi.costPerLead === null ? (selected.spendAmount ? "No leads yet" : "Add spend to calculate") : undefined}
            tip="Spend ÷ leads attributed to this campaign."
          />
        </div>
        <Card>
          <CardHeader title="Tracked links" description="Use these short links in bios, captions and stories to measure clicks." />
          {links.length === 0 ? (
            <EmptyState
              icon={Link2}
              title="No tracked links yet"
              description="Create a link with UTM parameters so clicks show up here and in your web analytics."
              action={canCreate ? <LinkBuilderDialog campaigns={[{ id: selected.id, name: selected.name }]} defaultCampaignId={selected.id} appUrl={env.APP_URL} /> : undefined}
            />
          ) : (
            <LinksTable links={links} appUrl={env.APP_URL} />
          )}
        </Card>
        {links.length > 0 && (
          <Card className="mt-6">
            <CardHeader
              title="Conversion by tracked link"
              description={
                unlinkedLeads > 0
                  ? `All time. ${formatNumber(unlinkedLeads)} lead${unlinkedLeads === 1 ? "" : "s"} in this campaign ${unlinkedLeads === 1 ? "isn't" : "aren't"} linked to a tracked link.`
                  : "All time. Leads count when they're linked to the tracked link they came from."
              }
            />
            <ConversionTable rows={linkRows} total={totalConversion(linkRows)} nameHeader="Tracked link" />
          </Card>
        )}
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
      {canCreate && ent.status === "trialing" && <TrialFeatureNote feature="campaigns" trialPlanId={ent.plan.id} />}
      <Card>
        <CardHeader
          title="Campaigns"
          action={
            <ButtonLink variant="link" size="sm" href={archived ? "/app/campaigns" : "/app/campaigns?archived=1"}>
              {archived ? "Hide archived" : "Show archived"}
            </ButtonLink>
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
          <>
            <div className="hidden md:block">
              <Table>
                <thead>
                  <tr>
                    <Th>Campaign</Th>
                    <Th>Status</Th>
                    <Th>Dates</Th>
                    <Th className="text-right">Clicks</Th>
                    <Th className="text-right">Leads</Th>
                    <Th className="text-right">Won revenue</Th>
                    <Th className="text-right">Spend</Th>
                    <Th className="text-right">ROI</Th>
                    <Th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {campaigns.map((x) => {
                    const { clicks, revenue } = campaignTotals(x);
                    return (
                      <tr key={x.id} className="hover:bg-subtle/50">
                        <Td>
                          <Link href={`/app/campaigns?c=${x.id}`} className="font-medium text-fg hover:text-primary">
                            {x.name}
                          </Link>
                          <p className="text-xs text-muted">Objective: {cap(x.objective)}</p>
                        </Td>
                        <Td>
                          <Badge tone={STATUS_TONE[x.status as keyof typeof STATUS_TONE] ?? "neutral"}>{cap(x.status)}</Badge>
                        </Td>
                        <Td className={cn("whitespace-nowrap text-xs", !x.startDate && !x.endDate && "text-muted")}>{dateRange(x.startDate, x.endDate)}</Td>
                        <Td className="text-right tabular">{formatNumber(clicks)}</Td>
                        <Td className="text-right tabular">{formatNumber(x.leads.length)}</Td>
                        <Td className="text-right tabular">{formatCurrency(revenue)}</Td>
                        <Td className="text-right tabular">{formatCurrency(x.spendAmount)}</Td>
                        <Td className="text-right tabular">{formatRoi(campaignRoi({ spend: x.spendAmount, revenue, leads: x.leads.length }).roi)}</Td>
                        <Td>
                          <CampaignRowActions campaign={serializeCampaign(x)} />
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
            {/* Phones: stacked items, so metrics and actions stay visible without a sideways scroll. */}
            <ul className="divide-y divide-border border-t border-border md:hidden">
              {campaigns.map((x) => {
                const { clicks, revenue } = campaignTotals(x);
                return (
                  <li key={x.id} className="px-5 py-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <Link href={`/app/campaigns?c=${x.id}`} className="min-w-0 font-medium break-words text-fg hover:text-primary">
                            {x.name}
                          </Link>
                          <Badge tone={STATUS_TONE[x.status as keyof typeof STATUS_TONE] ?? "neutral"}>{cap(x.status)}</Badge>
                        </div>
                        <p className="mt-0.5 text-xs text-muted">
                          Objective: {cap(x.objective)} · {dateRange(x.startDate, x.endDate)}
                        </p>
                      </div>
                      <CampaignRowActions campaign={serializeCampaign(x)} />
                    </div>
                    <dl className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-subtle/60 px-3 py-2">
                      <div className="min-w-0">
                        <dt className="text-xs text-muted">Clicks</dt>
                        <dd className="text-sm font-semibold text-fg tabular">{formatNumber(clicks)}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-xs text-muted">Leads</dt>
                        <dd className="text-sm font-semibold text-fg tabular">{formatNumber(x.leads.length)}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-xs text-muted">Won revenue</dt>
                        <dd className="text-sm font-semibold break-words text-fg tabular">{formatCurrency(revenue)}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-xs text-muted">Spend</dt>
                        <dd className="text-sm font-semibold break-words text-fg tabular">{formatCurrency(x.spendAmount)}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-xs text-muted">ROI</dt>
                        <dd className="text-sm font-semibold text-fg tabular">{formatRoi(campaignRoi({ spend: x.spendAmount, revenue, leads: x.leads.length }).roi)}</dd>
                      </div>
                    </dl>
                  </li>
                );
              })}
            </ul>
          </>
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
  const rows = links.map((l) => {
    const utm = parseJson<Partial<UtmParams>>(l.utmParameters, {});
    let full = l.destinationUrl;
    try {
      full = buildUtmUrl(l.destinationUrl, utm);
    } catch {}
    // Show host + path; the full URL with UTM parameters stays in the title.
    let dest = l.destinationUrl;
    try {
      const u = new URL(l.destinationUrl);
      dest = u.host + (u.pathname === "/" ? "" : u.pathname);
    } catch {}
    const short = `${appUrl.replace(/\/$/, "")}/l/${l.trackingCode}`;
    return { ...l, full, dest, short };
  });
  return (
    <>
      <div className="hidden md:block">
        <Table>
          <thead>
            <tr>
              <Th>Link</Th>
              <Th>Short link</Th>
              <Th className="text-right">Clicks</Th>
              <Th>Created</Th>
              <Th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {rows.map((l) => (
              <tr key={l.id}>
                <Td className="max-w-[280px]">
                  <p className="font-medium text-fg">{l.label}</p>
                  <p className="truncate text-xs text-muted" title={l.full}>
                    {l.dest}
                  </p>
                </Td>
                <Td>
                  <div className="flex items-center gap-2">
                    <code className="rounded bg-subtle px-1.5 py-0.5 text-xs text-fg-2">/l/{l.trackingCode}</code>
                    <CopyButton value={l.short} />
                  </div>
                </Td>
                <Td className="text-right tabular">{formatNumber(l.clickCount)}</Td>
                <Td className="whitespace-nowrap text-xs">{formatDate(l.createdAt)}</Td>
                <Td>
                  <DeleteLinkButton id={l.id} label={l.label} />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
      {/* Phones: keep Copy next to the short link so it can be pasted into a bio straight away. */}
      <ul className="divide-y divide-border border-t border-border md:hidden">
        {rows.map((l) => (
          <li key={l.id} className="space-y-2 px-5 py-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium break-words text-fg">{l.label}</p>
                <p className="truncate text-xs text-muted" title={l.full}>
                  {l.dest}
                </p>
              </div>
              <DeleteLinkButton id={l.id} label={l.label} />
            </div>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded bg-subtle px-2 py-1 text-xs text-fg-2">/l/{l.trackingCode}</code>
              <CopyButton value={l.short} />
            </div>
            <p className="text-xs text-muted">
              {formatNumber(l.clickCount)} {l.clickCount === 1 ? "click" : "clicks"} · Created {formatDate(l.createdAt)}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}

function campaignTotals(x: { trackedLinks: { clickCount: number }[]; leads: { status: string; valueAmount: number | null }[] }) {
  return {
    clicks: x.trackedLinks.reduce((s, l) => s + l.clickCount, 0),
    revenue: x.leads.filter((l) => l.status === "won").reduce((s, l) => s + (l.valueAmount ?? 0), 0),
  };
}

const dayMonth = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });

/** "24 Oct – 23 Nov 2026", "From 24 Oct 2026", "Until …" or "No dates set" (both dates are optional). Same locale and time zone as formatDate. */
function dateRange(start: Date | null, end: Date | null) {
  if (!start && !end) return "No dates set";
  if (!end) return `From ${formatDate(start)}`;
  if (!start) return `Until ${formatDate(end)}`;
  const sameYear = start.getFullYear() === end.getFullYear();
  return `${sameYear ? dayMonth.format(start) : formatDate(start)} – ${formatDate(end)}`;
}

function serializeCampaign(c: { id: string; name: string; objective: string; description: string; startDate: Date | null; endDate: Date | null; status: string; spendAmount: number | null }) {
  return {
    id: c.id,
    name: c.name,
    objective: c.objective,
    description: c.description,
    startDate: c.startDate ? c.startDate.toISOString().slice(0, 10) : "",
    endDate: c.endDate ? c.endDate.toISOString().slice(0, 10) : "",
    status: c.status,
    spend: c.spendAmount === null ? "" : String(c.spendAmount),
  };
}

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
