import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Download } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { parseJson } from "@/lib/json";
import { FORMULAS } from "@/lib/analytics/metrics";
import { FORMAT_LABELS, getPlatform, type Format } from "@/lib/platforms";
import { formatCurrency, formatDate, formatNumber, formatPercent, formatDateTime } from "@/lib/utils";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Stat } from "@/components/ui/misc";
import { ButtonLink } from "@/components/ui/button";
import { DemoNotice, PlatformIcon } from "@/components/domain";
import { TrendChart, CompareBars } from "@/components/charts";
import { BRAND } from "@/lib/brand";
import type { ReportData } from "../actions";
import { PrintButton } from "../client";

export const metadata = { title: "Report" };

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireWorkspace("analytics.view");
  const { id } = await params;
  const report = await db.report.findFirst({ where: { id, workspaceId: ctx.workspace.id } });
  if (!report) notFound();
  const d = parseJson<ReportData | null>(report.dataJson, null);
  if (!d) notFound();
  const tz = d.timezone;

  return (
    <div className="mx-auto max-w-4xl print:max-w-none">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href="/app/reports" className="flex items-center gap-1.5 text-sm text-muted hover:text-fg">
          <ArrowLeft className="size-4" /> All reports
        </Link>
        <div className="flex gap-2">
          <ButtonLink href={`/app/analytics/export?range=${d.periodDays}`} variant="secondary" prefetch={false}>
            <Download /> CSV data
          </ButtonLink>
          <PrintButton />
        </div>
      </div>

      <header className="mb-8 border-b border-border pb-6">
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
        <Stat label="Posts published" value={d.totals.posts} hint={`${d.totals.postsPrev} previous period`} />
        <Stat label="Reach" value={formatNumber(d.totals.reach, { compact: true })} delta={d.totals.reachChange !== null ? { value: d.totals.reachChange } : null} tip={FORMULAS.reach} />
        <Stat label="Engagement rate" value={formatPercent(d.totals.engagementRate)} tip={FORMULAS.engagementRate} />
        <Stat label="Follower change" value={d.totals.followerChange === null ? "—" : `${d.totals.followerChange >= 0 ? "+" : ""}${formatNumber(d.totals.followerChange)}`} tip={FORMULAS.followerChange} />
      </div>

      {d.trend.length > 1 && (
        <Card className="mb-6 break-inside-avoid">
          <CardHeader title="Trend" />
          <CardBody>
            <TrendChart data={d.trend} height={220} />
          </CardBody>
        </Card>
      )}

      <div className="mb-6 grid gap-6 md:grid-cols-2">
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

      <Card className="mb-6 break-inside-avoid">
        <CardHeader title="Top posts by reach" />
        <ul className="divide-y divide-border border-t border-border">
          {d.topPosts.map((p, i) => (
            <li key={i} className="flex items-center gap-3 px-5 py-3 text-sm">
              <span className="w-5 text-muted tabular">{i + 1}</span>
              <PlatformIcon platform={p.platform} size="sm" />
              <span className="min-w-0 flex-1 truncate">{p.caption}</span>
              <span className="hidden text-xs text-muted sm:inline">
                {FORMAT_LABELS[p.format as Format] ?? p.format} · {formatDate(p.publishedAt, tz)}
              </span>
              <span className="w-16 text-right tabular">{formatNumber(p.reach, { compact: true })}</span>
              <span className="w-14 text-right text-muted tabular">{formatPercent(p.engagementRate)}</span>
            </li>
          ))}
        </ul>
      </Card>

      <div className="mb-6 grid gap-6 md:grid-cols-2">
        <Card className="break-inside-avoid">
          <CardHeader title="Action plan progress" description={`${d.recommendations.completed} completed this period · ${d.recommendations.open} open`} />
          <CardBody>
            {d.recommendations.items.length ? (
              <ul className="space-y-1.5 text-sm">
                {d.recommendations.items.map((r) => (
                  <li key={r.title} className="flex justify-between gap-3">
                    <span className="truncate">{r.title}</span>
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
            <CardHeader title="Leads & revenue" description="Recorded in RF Media. Attribution is click-based and not proof of causation." />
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
        <p className="mt-1">Generated with {BRAND.name}. Accounts: {d.accounts.map((a) => `${getPlatform(a.platform).name} (${a.name})`).join(", ")}.</p>
      </footer>
    </div>
  );
}
