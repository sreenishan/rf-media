import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Download } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { parseJson } from "@/lib/json";
import { FORMULAS } from "@/lib/analytics/metrics";
import { FORMAT_LABELS, getPlatform, type Format } from "@/lib/platforms";
import { cn, formatCurrency, formatDate, formatNumber, formatPercent, formatDateTime } from "@/lib/utils";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Stat, Table, Th, Td } from "@/components/ui/misc";
import { ButtonLink } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { DemoNotice, PlatformIcon } from "@/components/domain";
import { TrendChart, CompareBars } from "@/components/charts";
import { BRAND } from "@/lib/brand";
import { getEntitlements } from "@/lib/billing/entitlements";
import { resolveReportBranding } from "@/lib/report-branding";
import type { ReportData } from "../actions";
import { PrintButton } from "../client";

/** White-labelled reports leave "RF Media" out of the title, which browsers print in the PDF header. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireWorkspace("analytics.view");
  const { id } = await params;
  const report = await db.report.findFirst({ where: { id, workspaceId: ctx.workspace.id }, select: { title: true } });
  if (!report) return { title: "Report" };
  const branding = resolveReportBranding(ctx.workspace, (await getEntitlements(ctx.workspace.id)).has("white_label"));
  return branding.showPlatformCredit ? { title: report.title } : { title: { absolute: branding.name ? `${report.title} · ${branding.name}` : report.title } };
}

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireWorkspace("analytics.view");
  const { id } = await params;
  const report = await db.report.findFirst({ where: { id, workspaceId: ctx.workspace.id } });
  if (!report) notFound();
  const d = parseJson<ReportData | null>(report.dataJson, null);
  if (!d) notFound();
  const tz = d.timezone;
  const branding = resolveReportBranding(ctx.workspace, (await getEntitlements(ctx.workspace.id)).has("white_label"));

  return (
    <div className="mx-auto max-w-4xl print:max-w-none">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href="/app/reports" className="flex items-center gap-1.5 text-sm text-muted hover:text-fg">
          <ArrowLeft className="size-4" /> All reports
        </Link>
        <div className="flex flex-wrap gap-2">
          {/* The export is live data counted back from today, so it is labelled as such rather than as this snapshot. */}
          <Tooltip content={`Downloads today's post-level analytics for the last ${d.periodDays} days. It can differ from this snapshot, which was captured on ${formatDateTime(report.createdAt, tz)}.`}>
            <ButtonLink href={`/app/analytics/export?range=${d.periodDays}`} variant="secondary" prefetch={false}>
              <Download /> Live data (CSV)
            </ButtonLink>
          </Tooltip>
          <PrintButton />
        </div>
      </div>

      <header className="mb-8 border-b border-border pb-6">
        {/* White-label: the agency's colour as an accent bar (never as text, so any colour stays readable). */}
        <div className="mb-5 h-1.5 rounded-full print:[print-color-adjust:exact]" style={{ background: branding.color ?? "var(--color-brand)" }} aria-hidden />
        {(branding.logoUrl || branding.name) && (
          <div className="mb-4 flex items-center gap-3">
            {branding.logoUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={branding.logoUrl} alt={branding.name ? `${branding.name} logo` : "Logo"} referrerPolicy="no-referrer" className="h-10 max-w-40 object-contain" />
            )}
            {branding.name && <p className="text-sm text-muted">Prepared by <span className="font-medium text-fg">{branding.name}</span></p>}
          </div>
        )}
        <p className="text-sm font-medium text-primary">{d.workspaceName}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{report.title}</h1>
        <p className="mt-1 text-sm text-muted">
          {formatDate(report.periodStart, tz)} – {formatDate(report.periodEnd, tz)} ({d.periodDays} days) · Created {formatDateTime(report.createdAt, tz)}
        </p>
        <div className="mt-3 flex flex-wrap gap-3">
          {d.accounts.map((a) => (
            <span key={a.name + a.platform} className="flex items-center gap-1.5 text-xs text-fg-2">
              <PlatformIcon platform={a.platform} size="sm" /> {a.name}
            </span>
          ))}
        </div>
      </header>

      {d.hasDemo && <DemoNotice>This report includes demo data from sample accounts. It is not a record of real results.</DemoNotice>}
      {d.notes && (
        <Card className="mb-6 p-5">
          <p className="mb-1 text-xs font-medium text-muted">Summary</p>
          <p className="text-sm whitespace-pre-line text-fg-2">{d.notes}</p>
        </Card>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        {/* != null guards: older snapshots may not have every comparison field. */}
        <Stat label="Posts published" value={d.totals.posts} hint={`${d.totals.postsPrev} in previous ${d.periodDays} days`} />
        <Stat
          label="Reach"
          value={formatNumber(d.totals.reach, { compact: true })}
          delta={d.totals.reachChange != null ? { value: d.totals.reachChange } : null}
          hint={d.totals.reachChange != null ? "vs previous period" : undefined}
          tip={FORMULAS.reach}
        />
        <Stat
          label="Engagement rate"
          value={formatPercent(d.totals.engagementRate)}
          delta={d.totals.engagementRateChange != null ? { value: d.totals.engagementRateChange, unit: "pts" } : null}
          hint={d.totals.engagementRateChange != null ? "vs previous period" : "Engagements ÷ reach"}
          tip={FORMULAS.engagementRate}
        />
        <Stat
          label="Follower change"
          value={d.totals.followerChange == null ? "—" : `${d.totals.followerChange >= 0 ? "+" : ""}${formatNumber(d.totals.followerChange)}`}
          hint={d.totals.followerChange == null ? "Not reported" : `Over ${d.periodDays} days`}
          tip={FORMULAS.followerChange}
        />
      </div>

      {d.trend.length > 1 && (
        <Card className="mb-6 break-inside-avoid">
          <CardHeader title="Performance trend" description="Daily totals across the accounts in this report." />
          <CardBody>
            <TrendChart data={d.trend} metrics={(["reach", "impressions", "engagements", "followers"] as const).filter((m) => d.trend.some((t) => (t[m] ?? 0) > 0))} height={220} />
          </CardBody>
        </Card>
      )}

      <div className="mb-6 grid gap-6 md:grid-cols-2 print:grid-cols-2">
        <Card className="break-inside-avoid">
          <CardHeader title="Engagement rate by format" />
          <CardBody>
            <CompareBars rows={d.byFormat.map((f) => ({ label: FORMAT_LABELS[f.key as Format] ?? f.key, value: f.engagementRate, meta: `${f.posts} posts` }))} />
          </CardBody>
        </Card>
        <Card className="break-inside-avoid">
          <CardHeader title="Engagement rate by pillar" />
          <CardBody>
            {d.byPillar.length ? <CompareBars rows={d.byPillar.map((p) => ({ label: p.key, value: p.engagementRate, meta: `${p.posts} posts` }))} /> : <p className="text-sm text-muted">No posts tagged with pillars.</p>}
          </CardBody>
        </Card>
      </div>

      <Card className="mb-6 break-inside-avoid overflow-hidden">
        <CardHeader title="Top posts by reach" />
        <Table className="[&_tbody_tr:last-child_td]:border-b-0">
          <thead>
            <tr>
              <Th className="w-10 max-sm:hidden">#</Th>
              <Th className="max-sm:pl-5">Post</Th>
              <Th className="text-right max-sm:px-2">Reach</Th>
              <Th className="text-right max-sm:px-2 max-sm:last:pr-4">Eng. rate</Th>
            </tr>
          </thead>
          <tbody>
            {d.topPosts.map((p, i) => (
              <tr key={i}>
                <Td className="text-muted tabular max-sm:hidden">{i + 1}</Td>
                <Td className="max-sm:pl-5 max-sm:pr-2">
                  <div className="flex items-start gap-2.5">
                    <PlatformIcon platform={p.platform} size="sm" className="mt-0.5" />
                    <div className="min-w-0">
                      <p className="line-clamp-2 text-fg print:line-clamp-none">{p.caption}</p>
                      <p className="text-xs text-muted">
                        <span className="tabular sm:hidden print:hidden">#{i + 1} · </span>
                        {FORMAT_LABELS[p.format as Format] ?? p.format} · <span className="whitespace-nowrap">{formatDate(p.publishedAt, tz)}</span>
                      </p>
                    </div>
                  </div>
                </Td>
                <Td className="text-right text-fg tabular whitespace-nowrap max-sm:px-2">{formatNumber(p.reach, { compact: true })}</Td>
                <Td className="text-right tabular whitespace-nowrap max-sm:px-2 max-sm:last:pr-4">{formatPercent(p.engagementRate)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>

      {/* Two columns only when there is a second card, so Action plan progress never sits alone at half width. */}
      <div className={cn("mb-6 grid gap-6", d.revenue && "md:grid-cols-2 print:grid-cols-2")}>
        <Card className="break-inside-avoid">
          <CardHeader title="Action plan progress" description={`${d.recommendations.completed} completed this period · ${d.recommendations.open} open`} />
          <CardBody>
            {d.recommendations.items.length ? (
              <ul className="space-y-1.5 text-sm">
                {d.recommendations.items.map((r) => (
                  <li key={r.title} className="flex justify-between gap-3">
                    <span className="truncate print:whitespace-normal">{r.title}</span>
                    <span className="text-xs text-muted">{r.status === "completed" ? "Done" : "In progress"}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">No actions completed or in progress.</p>
            )}
          </CardBody>
        </Card>
        {d.revenue && (
          <Card className="break-inside-avoid">
            <CardHeader title="Leads & revenue" description={`${branding.showPlatformCredit ? `Recorded in ${BRAND.name}. ` : ""}Attribution is click-based and not proof of causation.`} />
            <CardBody className="grid grid-cols-2 gap-4 text-sm">
              <div><p className="text-xs text-muted">Tracked link clicks</p><p className="text-lg font-semibold tabular">{formatNumber(d.revenue.clicks)}</p></div>
              <div><p className="text-xs text-muted">Leads</p><p className="text-lg font-semibold tabular">{d.revenue.leads}</p></div>
              <div><p className="text-xs text-muted">Won</p><p className="text-lg font-semibold tabular">{d.revenue.won}</p></div>
              <div><p className="text-xs text-muted">Won value</p><p className="text-lg font-semibold tabular">{formatCurrency(d.revenue.value)}</p></div>
            </CardBody>
          </Card>
        )}
      </div>

      <footer className="border-t border-border pt-4 text-xs text-muted">
        <p>
          Sources: {d.hasDemo ? "demo data and " : ""}platform-reported metrics{d.lastSync ? `, last synced ${formatDateTime(d.lastSync, tz)}` : ""}. Engagement rate = {FORMULAS.engagementRate}. Missing metrics are shown as “—” and never estimated.
        </p>
        <p className="mt-1">
          {branding.showPlatformCredit ? `Generated with ${BRAND.name}. ` : branding.name ? `Prepared by ${branding.name}. ` : ""}
          Accounts: {d.accounts.map((a) => `${getPlatform(a.platform).name} · ${a.name}`).join(", ")}.
        </p>
      </footer>
    </div>
  );
}
