import { Download, Info, Users } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { db, searchText } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { getEntitlements } from "@/lib/billing/entitlements";
import { formatCurrency, formatDate, formatNumber, formatPercent } from "@/lib/utils";
import { PageHeader, EmptyState, Table, Th, Td } from "@/components/ui/misc";
import { Card, CardHeader, CardBody } from "@/components/ui/card";
import { ButtonLink } from "@/components/ui/button";
import { TrialFeatureNote, UpgradeCard } from "@/components/upgrade-card";
import { InfoTip } from "@/components/ui/tooltip";
import { DemoBadge } from "@/components/domain";
import { RangeLinks } from "@/components/range-links";
import { LeadDialog, LeadRowActions, LeadFilters, LeadStatusSelect } from "./client";
import { conversion, totalConversion, type ConversionRow } from "@/lib/conversion";
import { ConversionTable, type ConversionTableRow } from "@/components/conversion-table";
import { scoreLead, scoringContext } from "@/lib/lead-score";
import { LeadScoreBadge, biggestGap } from "@/components/lead-score";

const LEAD_SCORE_HELP =
  "0–100 from stage, expected value, how often leads from this source close, the campaign's track record and how recently the lead was updated. Hover a score for the reasons. Won and lost leads aren't scored.";

export const metadata = { title: "Leads & revenue" };

const RANGES = { "30": 30, "90": 90, "365": 365 } as const;

// Kept in sync with the copy in ./client.tsx (a helper exported from a "use client" module can't run on the server).
const SOURCE_LABELS: Record<string, string> = { tracked_link: "Tracked link", whatsapp: "WhatsApp", linkedin: "LinkedIn", youtube: "YouTube" };
function sourceLabel(source: string) {
  if (SOURCE_LABELS[source]) return SOURCE_LABELS[source];
  const s = source.replace(/_/g, " ");
  return s ? s[0]!.toUpperCase() + s.slice(1) : s;
}

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; range?: string; sort?: string }> }) {
  const ctx = await requireWorkspace("revenue.manage");
  const sp = await searchParams;
  const ent = await getEntitlements(ctx.workspace.id);
  const canCreate = ent.has("leads");
  const wsId = ctx.workspace.id;
  const rangeKey = (sp.range && sp.range in RANGES ? sp.range : "90") as keyof typeof RANGES;
  const since = new Date(Date.now() - RANGES[rangeKey] * 86400_000);

  const where: Prisma.LeadWhereInput = {
    workspaceId: wsId,
    ...(sp.status && { status: sp.status }),
    ...(sp.q && { OR: [{ name: searchText(sp.q) }, { contact: searchText(sp.q) }, { notes: searchText(sp.q) }] }),
  };

  const [leadRows, campaigns, links, reachAgg, demoPosts, clicks, rangeLeads, clicksByLink, linkCampaigns, history] = await Promise.all([
    db.lead.findMany({ where, orderBy: { createdAt: "desc" }, take: 200, include: { campaign: { select: { name: true } } } }),
    db.campaign.findMany({ where: { workspaceId: wsId }, select: { id: true, name: true }, orderBy: { createdAt: "desc" } }),
    db.trackedLink.findMany({ where: { workspaceId: wsId }, select: { id: true, label: true }, orderBy: { createdAt: "desc" } }),
    db.platformPost.aggregate({ where: { workspaceId: wsId, publishedAt: { gte: since } }, _sum: { reach: true } }),
    db.platformPost.count({ where: { workspaceId: wsId, publishedAt: { gte: since }, source: "demo" } }),
    db.linkClick.count({ where: { occurredAt: { gte: since }, trackedLink: { workspaceId: wsId } } }),
    db.lead.findMany({ where: { workspaceId: wsId, createdAt: { gte: since } }, select: { status: true, valueAmount: true, campaignId: true } }),
    db.linkClick.groupBy({ by: ["trackedLinkId"], where: { occurredAt: { gte: since }, trackedLink: { workspaceId: wsId } }, _count: { _all: true } }),
    db.trackedLink.findMany({ where: { workspaceId: wsId }, select: { id: true, campaignId: true } }),
    db.lead.findMany({ where: { workspaceId: wsId }, select: { id: true, source: true, campaignId: true, status: true, valueAmount: true } }),
  ]);

  // Lead scores from this workspace's own won/lost history; closed leads aren't scored.
  const scoring = scoringContext(history);
  const now = new Date();
  const scoreOf = new Map(leadRows.map((l) => [l.id, scoreLead(l, scoring, sourceLabel, now)]));
  const sortByScore = sp.sort === "score";
  const leads = sortByScore ? [...leadRows].sort((a, b) => (scoreOf.get(b.id)?.score ?? -1) - (scoreOf.get(a.id)?.score ?? -1)) : leadRows;

  // Conversion by campaign for the same period: link clicks, leads and wins per campaign.
  const campaignOfLink = new Map(linkCampaigns.map((l) => [l.id, l.campaignId]));
  const byCampaign = new Map<string | null, ConversionRow>();
  const bucket = (id: string | null) => byCampaign.get(id) ?? (byCampaign.set(id, { clicks: 0, leads: 0, won: 0, revenue: 0 }), byCampaign.get(id)!);
  for (const c of clicksByLink) bucket(campaignOfLink.get(c.trackedLinkId) ?? null).clicks += c._count._all;
  for (const l of rangeLeads) {
    const b = bucket(l.campaignId);
    b.leads++;
    if (l.status === "won") {
      b.won++;
      b.revenue += l.valueAmount ?? 0;
    }
  }
  const campaignName = new Map(campaigns.map((c) => [c.id, c.name]));
  const conversionRows: ConversionTableRow[] = [...byCampaign.entries()]
    .map(([id, row]) => ({
      ...conversion(row),
      key: id ?? "none",
      label: id ? (campaignName.get(id) ?? "Deleted campaign") : "No campaign",
      href: id ? `/app/campaigns?c=${id}` : undefined,
    }))
    // Campaigns first (most leads first); unassigned last.
    .sort((a, b) => (a.key === "none" ? 1 : b.key === "none" ? -1 : b.leads - a.leads || b.clicks - a.clicks));

  const reach = reachAgg._sum.reach ?? 0;
  const leadCount = rangeLeads.length;
  const qualified = rangeLeads.filter((l) => l.status === "qualified" || l.status === "won").length;
  const won = rangeLeads.filter((l) => l.status === "won");
  const revenue = won.reduce((s, l) => s + (l.valueAmount ?? 0), 0);

  // rateOf names the previous step, so each conversion line reads on its own ("8.5% of link clicks").
  const steps: { label: string; value: number; hint: string; rateOf?: string; sub?: string; demo?: boolean }[] = [
    { label: "Reach", value: reach, hint: "Accounts reached by posts (platform-reported)", demo: demoPosts > 0 },
    { label: "Link clicks", value: clicks, hint: "Clicks on your tracked short links", rateOf: "of reach" },
    { label: "Leads", value: leadCount, hint: "Leads recorded in this period", rateOf: "of link clicks" },
    { label: "Qualified", value: qualified, hint: "Leads marked Qualified or Won", rateOf: "of leads" },
    {
      label: "Won",
      value: won.length,
      hint: "Leads marked Won. Revenue is the value your team entered, not verified payments.",
      rateOf: "of qualified leads",
      sub: `${formatCurrency(revenue)} won revenue`,
    },
  ];
  const filtered = Boolean(sp.q || sp.status);

  const exportHref = `/app/leads/export${sp.status ? `?status=${encodeURIComponent(sp.status)}` : ""}`;

  return (
    <>
      <PageHeader
        title="Leads & revenue"
        description="Record enquiries and sales from social, and see how reach turns into revenue."
        actions={
          <>
            <ButtonLink href={exportHref} variant="secondary" prefetch={false}>
              <Download /> Export CSV
            </ButtonLink>
            {canCreate && <LeadDialog campaigns={campaigns} links={links} />}
          </>
        }
      />
      {!canCreate && <UpgradeCard feature="leads" />}
      {canCreate && ent.status === "trialing" && <TrialFeatureNote feature="leads" trialPlanId={ent.plan.id} />}

      <Card className="mb-6">
        <CardHeader
          title="Funnel"
          description={`Last ${RANGES[rangeKey]} days`}
          tip="Each step uses a different data source, so conversion rates are indicative, not exact."
          action={<RangeLinks current={RANGES[rangeKey]} options={[30, 90, 365]} size="sm" />}
        />
        <CardBody>
          <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
            {steps.map((s, i) => {
              const prev = i > 0 ? steps[i - 1]!.value : null;
              const rate = prev ? (s.value / prev) * 100 : null;
              return (
                <li key={s.label} className="min-w-0 rounded-lg border border-border bg-subtle/50 p-3 max-sm:last:col-span-2">
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-medium text-muted">
                    {s.label}
                    <InfoTip>{s.hint}</InfoTip>
                  </div>
                  <p className="mt-1.5 text-xl font-semibold tabular">{formatNumber(s.value)}</p>
                  {s.sub && <p className="mt-1 text-[13px] font-semibold text-fg tabular">{s.sub}</p>}
                  {rate !== null ? (
                    <p className="mt-0.5 text-xs text-muted tabular">
                      {rate > 0 && rate < 0.1 ? "<0.1%" : formatPercent(rate)} {s.rateOf}
                    </p>
                  ) : (
                    i > 0 && (
                      <p aria-hidden className="mt-0.5 text-xs text-faint">
                        —
                      </p>
                    )
                  )}
                  {/* Reach has no conversion line, so the demo label sits right under the number it qualifies. */}
                  {s.demo && (
                    <div className="mt-1.5">
                      <DemoBadge />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          <p className="mt-4 flex items-start gap-2 text-xs text-muted">
            <Info className="mt-0.5 size-3.5 shrink-0" />
            Attribution is click-based and last-touch: a lead is linked to the campaign or tracked link you assign. This shows correlation, not proof that a post
            caused a sale. Revenue is what your team enters, not verified payments.
          </p>
        </CardBody>
      </Card>

      <Card className="mb-6">
        <CardHeader
          title="Conversion by campaign"
          description={`Last ${RANGES[rangeKey]} days · which campaigns turn clicks into leads, and leads into sales`}
          tip="Clicks come from your tracked short links. Leads and wins are counted by the campaign you assign them to."
        />
        {conversionRows.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No clicks or leads in this period"
            description="Create tracked links for your campaigns and link new leads to a campaign to compare conversion."
            className="py-8"
          />
        ) : (
          <ConversionTable rows={conversionRows} total={totalConversion(conversionRows)} />
        )}
      </Card>

      <Card>
        <CardHeader
          title="Leads"
          description={`${formatNumber(leads.length)} shown`}
          className="max-sm:*:w-full"
          action={<LeadFilters q={sp.q ?? ""} status={sp.status ?? ""} sort={sortByScore ? "score" : ""} />}
        />
        {leads.length === 0 ? (
          <EmptyState
            icon={Users}
            title={filtered ? "No leads match these filters" : "No leads yet"}
            description={
              filtered
                ? "Try clearing the search or status filter."
                : "Add enquiries from DMs, calls or forms. Link them to a campaign to see which content brings in business."
            }
            action={
              filtered ? (
                <ButtonLink variant="secondary" href={`/app/leads${sp.range ? `?range=${rangeKey}` : ""}`}>
                  Clear filters
                </ButtonLink>
              ) : canCreate ? (
                <LeadDialog campaigns={campaigns} links={links} />
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="hidden md:block">
              <Table>
                <thead>
                  <tr>
                    <Th>Lead</Th>
                    <Th>
                      <span className="inline-flex items-center gap-1">
                        Score <InfoTip>{LEAD_SCORE_HELP}</InfoTip>
                      </span>
                    </Th>
                    <Th>Source</Th>
                    <Th>Campaign</Th>
                    <Th>Status</Th>
                    <Th className="text-right">Value</Th>
                    <Th>Added</Th>
                    <Th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {leads.map((l) => (
                    <tr key={l.id} className="hover:bg-subtle/50">
                      <Td>
                        <p className="font-medium text-fg">{l.name}</p>
                        {l.contact && <p className="text-xs text-muted">{l.contact}</p>}
                      </Td>
                      <Td>
                        <LeadScoreBadge score={scoreOf.get(l.id) ?? null} />
                      </Td>
                      <Td>{sourceLabel(l.source)}</Td>
                      <Td>{l.campaign?.name ?? <span className="text-faint">—</span>}</Td>
                      <Td>
                        <LeadStatusSelect id={l.id} status={l.status} name={l.name} />
                      </Td>
                      <Td className="text-right tabular">{formatCurrency(l.valueAmount, l.currency)}</Td>
                      <Td className="whitespace-nowrap text-xs">{formatDate(l.createdAt)}</Td>
                      <Td>
                        <LeadRowActions lead={toLeadForm(l)} campaigns={campaigns} links={links} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            {/* Phones: one stacked item per lead, so status and actions are reachable without a sideways scroll. */}
            <ul className="divide-y divide-border border-t border-border md:hidden">
              {leads.map((l) => (
                <li key={l.id} className="space-y-2.5 px-5 py-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-fg">{l.name}</p>
                      {l.contact && <p className="truncate text-xs text-muted">{l.contact}</p>}
                    </div>
                    {l.valueAmount != null ? (
                      <p className="shrink-0 text-sm font-medium text-fg tabular">{formatCurrency(l.valueAmount, l.currency)}</p>
                    ) : (
                      <p className="shrink-0 text-sm text-faint">
                        <span aria-hidden>—</span>
                        <span className="sr-only">No value</span>
                      </p>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <LeadStatusSelect id={l.id} status={l.status} name={l.name} className="h-9" />
                    <LeadRowActions lead={toLeadForm(l)} campaigns={campaigns} links={links} />
                  </div>
                  <p className="text-xs text-muted">{[sourceLabel(l.source), l.campaign?.name, formatDate(l.createdAt)].filter(Boolean).join(" · ")}</p>
                  {scoreOf.get(l.id) && (
                    <div className="flex items-center gap-2 text-xs">
                      <LeadScoreBadge score={scoreOf.get(l.id)!} />
                      <span className="min-w-0 text-muted">{biggestGap(scoreOf.get(l.id)!)?.reason}</span>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </>
  );
}

function toLeadForm(l: {
  id: string;
  name: string;
  contact: string;
  source: string;
  campaignId: string | null;
  trackedLinkId: string | null;
  status: string;
  valueAmount: number | null;
  notes: string;
}) {
  return {
    id: l.id,
    name: l.name,
    contact: l.contact,
    source: l.source,
    campaignId: l.campaignId ?? "",
    trackedLinkId: l.trackedLinkId ?? "",
    status: l.status,
    valueAmount: l.valueAmount?.toString() ?? "",
    notes: l.notes,
  };
}
