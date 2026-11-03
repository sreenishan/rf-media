import Link from "next/link";
import { Download, Info, Users } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { getEntitlements } from "@/lib/billing/entitlements";
import { formatCurrency, formatDate, formatNumber, formatPercent } from "@/lib/utils";
import { PageHeader, EmptyState, Table, Th, Td } from "@/components/ui/misc";
import { Card, CardHeader, CardBody } from "@/components/ui/card";
import { ButtonLink } from "@/components/ui/button";
import { UpgradeCard } from "@/components/upgrade-card";
import { InfoTip } from "@/components/ui/tooltip";
import { DemoBadge } from "@/components/domain";
import { LeadDialog, LeadRowActions, LeadFilters, LeadStatusSelect } from "./client";

export const metadata = { title: "Leads & revenue" };

const RANGES = { "30": 30, "90": 90, "365": 365 } as const;

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; range?: string }> }) {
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
    ...(sp.q && { OR: [{ name: { contains: sp.q } }, { contact: { contains: sp.q } }, { notes: { contains: sp.q } }] }),
  };

  const [leads, campaigns, links, reachAgg, demoPosts, clicks, rangeLeads] = await Promise.all([
    db.lead.findMany({ where, orderBy: { createdAt: "desc" }, take: 200, include: { campaign: { select: { name: true } } } }),
    db.campaign.findMany({ where: { workspaceId: wsId }, select: { id: true, name: true }, orderBy: { createdAt: "desc" } }),
    db.trackedLink.findMany({ where: { workspaceId: wsId }, select: { id: true, label: true }, orderBy: { createdAt: "desc" } }),
    db.platformPost.aggregate({ where: { workspaceId: wsId, publishedAt: { gte: since } }, _sum: { reach: true } }),
    db.platformPost.count({ where: { workspaceId: wsId, publishedAt: { gte: since }, source: "demo" } }),
    db.linkClick.count({ where: { occurredAt: { gte: since }, trackedLink: { workspaceId: wsId } } }),
    db.lead.findMany({ where: { workspaceId: wsId, createdAt: { gte: since } }, select: { status: true, valueAmount: true } }),
  ]);

  const reach = reachAgg._sum.reach ?? 0;
  const leadCount = rangeLeads.length;
  const qualified = rangeLeads.filter((l) => l.status === "qualified" || l.status === "won").length;
  const won = rangeLeads.filter((l) => l.status === "won");
  const revenue = won.reduce((s, l) => s + (l.valueAmount ?? 0), 0);

  const steps = [
    { label: "Reach", value: reach, hint: "Accounts reached by posts (platform-reported)", demo: demoPosts > 0 },
    { label: "Link clicks", value: clicks, hint: "Clicks on your tracked short links" },
    { label: "Leads", value: leadCount, hint: "Leads recorded in this period" },
    { label: "Qualified", value: qualified, hint: "Leads marked Qualified or Won" },
    { label: "Won", value: won.length, hint: formatCurrency(revenue) + " revenue entered" },
  ];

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

      <Card className="mb-6">
        <CardHeader
          title="Funnel"
          description={`Last ${RANGES[rangeKey]} days`}
          tip="Each step uses a different data source, so conversion rates are indicative, not exact."
          action={
            <div className="flex gap-1">
              {Object.keys(RANGES).map((r) => (
                <Link
                  key={r}
                  href={`/app/leads?range=${r}`}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium ${r === rangeKey ? "bg-primary-soft text-primary" : "text-muted hover:bg-hover"}`}
                >
                  {r}d
                </Link>
              ))}
            </div>
          }
        />
        <CardBody>
          <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {steps.map((s, i) => {
              const prev = i > 0 ? steps[i - 1]!.value : null;
              const rate = prev ? (s.value / prev) * 100 : null;
              return (
                <li key={s.label} className="rounded-lg border border-border bg-subtle/50 p-3">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
                    {s.label}
                    <InfoTip>{s.hint}</InfoTip>
                    {s.demo && <DemoBadge />}
                  </div>
                  <p className="mt-1.5 text-xl font-semibold tabular">{formatNumber(s.value)}</p>
                  {rate !== null && <p className="mt-0.5 text-xs text-muted tabular">{prev ? `${formatPercent(rate)} of previous` : "—"}</p>}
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

      <Card>
        <CardHeader title="Leads" description={`${formatNumber(leads.length)} shown`} action={<LeadFilters q={sp.q ?? ""} status={sp.status ?? ""} />} />
        {leads.length === 0 ? (
          <EmptyState
            icon={Users}
            title={sp.q || sp.status ? "No leads match these filters" : "No leads yet"}
            description={
              sp.q || sp.status
                ? "Try clearing the search or status filter."
                : "Add enquiries from DMs, calls or forms. Link them to a campaign to see which content brings in business."
            }
            action={canCreate && !sp.q && !sp.status ? <LeadDialog campaigns={campaigns} links={links} /> : undefined}
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Lead</Th>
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
                  <Td className="capitalize">{l.source}</Td>
                  <Td>{l.campaign?.name ?? <span className="text-faint">—</span>}</Td>
                  <Td>
                    <LeadStatusSelect id={l.id} status={l.status} />
                  </Td>
                  <Td className="text-right tabular">{formatCurrency(l.valueAmount, l.currency)}</Td>
                  <Td className="whitespace-nowrap text-xs">{formatDate(l.createdAt)}</Td>
                  <Td>
                    <LeadRowActions
                      lead={{
                        id: l.id,
                        name: l.name,
                        contact: l.contact,
                        source: l.source,
                        campaignId: l.campaignId ?? "",
                        trackedLinkId: l.trackedLinkId ?? "",
                        status: l.status,
                        valueAmount: l.valueAmount?.toString() ?? "",
                        notes: l.notes,
                      }}
                      campaigns={campaigns}
                      links={links}
                    />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
