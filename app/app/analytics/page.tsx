import Link from "next/link";
import { ChartLine, Download, Eye, Heart, Link2, Send, Users, Info } from "lucide-react";
import { requireWorkspace } from "@/lib/workspace";
import { overview, rangeFromParam } from "@/lib/analytics/queries";
import { FORMULAS, engagementRate, engagements } from "@/lib/analytics/metrics";
import { FORMAT_LABELS, getPlatform, type Format } from "@/lib/platforms";
import { formatInZone } from "@/lib/time";
import { formatNumber, formatPercent } from "@/lib/utils";
import { PageHeader, Stat, EmptyState, Table, Td, Th } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ButtonLink } from "@/components/ui/button";
import { DataSource, DemoNotice, PlatformIcon, DemoBadge } from "@/components/domain";
import { TrendChart, CompareBars } from "@/components/charts";
import { RangeLinks } from "@/components/range-links";
import { AccountFilter } from "./account-filter";

export const metadata = { title: "Analytics" };

type SP = { range?: string; account?: string; sort?: string };

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requireWorkspace("analytics.view");
  const sp = await searchParams;
  const range = rangeFromParam(sp.range);
  const ov = await overview(ctx.workspace.id, range, sp.account ? [sp.account] : undefined);
  const tz = ctx.workspace.timezone;
  const allAccounts = sp.account ? (await overview(ctx.workspace.id, range)).accounts : ov.accounts;

  const sort = sp.sort === "reach" || sp.sort === "er" ? sp.sort : "date";
  const posts = [...ov.posts].sort((a, b) =>
    sort === "reach" ? (b.reach ?? 0) - (a.reach ?? 0) : sort === "er" ? (engagementRate(b) ?? -1) - (engagementRate(a) ?? -1) : b.publishedAt.getTime() - a.publishedAt.getTime(),
  );
  const overallEr = ov.totals.engagementRate;

  // Plain-language explanation of notable changes.
  const notes: string[] = [];
  if (ov.totals.reachChange !== null && Math.abs(ov.totals.reachChange) >= 10) {
    const postDiff = ov.totals.posts - ov.totals.postsPrev;
    notes.push(
      `Reach is ${ov.totals.reachChange > 0 ? "up" : "down"} ${Math.abs(ov.totals.reachChange).toFixed(0)}% compared with the previous ${range.days} days.` +
        (postDiff !== 0 ? ` You published ${Math.abs(postDiff)} ${postDiff > 0 ? "more" : "fewer"} posts (${ov.totals.posts} vs ${ov.totals.postsPrev}), which is a likely contributor.` : " Posting volume was the same, so content or timing may explain the difference."),
    );
  }
  if (ov.totals.engagementRateChange !== null && Math.abs(ov.totals.engagementRateChange) >= 0.5) {
    const best = ov.byFormat[0];
    notes.push(
      `Engagement rate moved ${ov.totals.engagementRateChange > 0 ? "up" : "down"} ${Math.abs(ov.totals.engagementRateChange).toFixed(1)} percentage points.` +
        (best ? ` ${FORMAT_LABELS[best.key as Format] ?? best.key} posts had the highest rate this period (${formatPercent(best.engagementRate)}).` : ""),
    );
  }

  const qs = new URLSearchParams({ range: String(range.days), ...(sp.account && { account: sp.account }) }).toString();
  const sortHref = (s: string) => `/app/analytics?${new URLSearchParams({ range: String(range.days), ...(sp.account && { account: sp.account }), sort: s })}`;

  return (
    <>
      <PageHeader
        title="Analytics"
        description="Account and post performance from connected platforms. Hover the info icons to see how each metric is calculated."
        actions={
          <>
            <AccountFilter accounts={allAccounts.map((a) => ({ id: a.id, label: `${getPlatform(a.platform).name} · ${a.displayName}` }))} value={sp.account ?? ""} />
            <RangeLinks current={range.days} />
            {ov.hasData && (
              <ButtonLink href={`/app/analytics/export?${qs}`} variant="secondary" prefetch={false}>
                <Download /> CSV
              </ButtonLink>
            )}
          </>
        }
      />
      {ov.hasDemo && <DemoNotice />}

      {!ov.hasData ? (
        <Card>
          <EmptyState
            icon={ChartLine}
            title={ov.accounts.length ? "No data for this period" : "No connected accounts"}
            description={ov.accounts.length ? "Try a longer date range, or sync your accounts." : "Connect an account to import its analytics. We never show estimated numbers as real results."}
            action={<ButtonLink href="/app/accounts" variant="secondary">Manage accounts</ButtonLink>}
          />
        </Card>
      ) : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat label="Posts published" value={ov.totals.posts} hint={`${ov.totals.postsPrev} previous period`} icon={Send} />
            <Stat label="Reach" value={formatNumber(ov.totals.reach, { compact: true })} delta={ov.totals.reachChange !== null ? { value: ov.totals.reachChange } : null} tip={FORMULAS.reach} icon={Eye} />
            <Stat label="Engagements" value={formatNumber(ov.totals.engagements, { compact: true })} tip={FORMULAS.engagements} icon={Heart} hint="Calculated" />
            <Stat label="Engagement rate" value={formatPercent(ov.totals.engagementRate)} tip={FORMULAS.engagementRate} icon={Heart} hint="Calculated, by reach" />
            <Stat
              label="Follower change"
              value={ov.totals.followerChange === null ? "—" : `${ov.totals.followerChange >= 0 ? "+" : ""}${formatNumber(ov.totals.followerChange)}`}
              tip={FORMULAS.followerChange}
              icon={Users}
              hint={`Link clicks: ${formatNumber(ov.totals.clicks)}`}
            />
          </div>

          {notes.length > 0 && (
            <Card className="mb-6 border-info/20 bg-info-soft/50">
              <div className="flex gap-3 p-4 text-sm">
                <Info className="mt-0.5 size-4 shrink-0 text-info" />
                <div className="space-y-1 text-fg-2">
                  <p className="font-medium text-fg">What changed</p>
                  {notes.map((n) => (
                    <p key={n}>{n}</p>
                  ))}
                  <p className="text-xs text-muted">These are observations, not proof of cause.</p>
                </div>
              </div>
            </Card>
          )}

          <Card className="mb-6">
            <CardHeader title="Trends" description="Daily totals. Reach and followers are platform-reported; engagements are summed from posts published that day." />
            <CardBody>
              <TrendChart data={ov.trend} height={260} />
              <DataSource className="mt-4" source={ov.hasDemo ? "Demo data" : "Platform-reported"} syncedAt={ov.lastSync} sample={`${ov.accounts.length} account${ov.accounts.length === 1 ? "" : "s"}, ${ov.totals.posts} posts`} />
            </CardBody>
          </Card>

          <div className="mb-6 grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="By format" description="Engagement rate per format. The line marks your overall average." tip={FORMULAS.engagementRate} />
              <CardBody>
                <CompareBars
                  rows={ov.byFormat.map((f) => ({ label: FORMAT_LABELS[f.key as Format] ?? f.key, value: f.engagementRate, meta: `${f.posts} posts` }))}
                  baseline={overallEr !== null ? { value: overallEr, label: `Overall ${formatPercent(overallEr)}` } : null}
                />
                <p className="mt-4 text-xs text-muted">Groups with fewer than 5 posts are directional only.</p>
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="By content pillar" description="Which themes resonate. Untagged posts are excluded." />
              <CardBody>
                {ov.byPillar.length === 0 ? (
                  <EmptyState title="No posts tagged with pillars" description="Tag posts with a content pillar in the studio to compare topics." className="py-6" />
                ) : (
                  <CompareBars
                    rows={ov.byPillar.map((p) => ({ label: p.key, value: p.engagementRate, meta: `${p.posts} posts`, color: ov.posts.find((x) => x.pillar?.name === p.key)?.pillar?.color }))}
                    baseline={overallEr !== null ? { value: overallEr, label: `Overall ${formatPercent(overallEr)}` } : null}
                  />
                )}
              </CardBody>
            </Card>
          </div>

          <Card className="mb-6">
            <CardHeader title="Accounts" description="Per-account summary for this period." />
            <Table>
              <thead>
                <tr>
                  <Th>Account</Th>
                  <Th className="text-right">Posts</Th>
                  <Th className="text-right">Reach (posts)</Th>
                  <Th className="text-right">Engagement rate</Th>
                  <Th>Notes</Th>
                </tr>
              </thead>
              <tbody>
                {ov.accounts.map((a) => {
                  const ap = ov.posts.filter((p) => p.socialAccountId === a.id);
                  const reach = ap.reduce((s, p) => s + (p.reach ?? 0), 0);
                  const er = ap.length ? (ap.reduce((s, p) => s + engagements(p), 0) / Math.max(1, reach)) * 100 : null;
                  return (
                    <tr key={a.id}>
                      <Td>
                        <span className="flex items-center gap-2 whitespace-nowrap">
                          <PlatformIcon platform={a.platform} size="sm" /> {a.displayName} {a.isDemo && <DemoBadge />}
                        </span>
                      </Td>
                      <Td className="text-right tabular">{ap.length}</Td>
                      <Td className="text-right tabular">{formatNumber(reach)}</Td>
                      <Td className="text-right tabular">{formatPercent(er)}</Td>
                      <Td className="max-w-[260px] text-xs text-muted">{getPlatform(a.platform).analyticsNotes}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </Card>

          <Card className="overflow-hidden">
            <CardHeader
              title="Posts"
              description={`${posts.length} posts in this period.`}
              action={
                <div className="flex gap-1 text-xs">
                  {[["date", "Newest"], ["reach", "Reach"], ["er", "Engagement rate"]].map(([k, l]) => (
                    <Link key={k} href={sortHref(k!)} className={`rounded-md px-2 py-1 font-medium ${sort === k ? "bg-hover text-fg" : "text-muted hover:text-fg"}`}>
                      {l}
                    </Link>
                  ))}
                </div>
              }
            />
            <Table>
              <thead>
                <tr>
                  <Th>Post</Th>
                  <Th>Format</Th>
                  <Th>Published</Th>
                  <Th className="text-right">Reach</Th>
                  <Th className="text-right">Engagements</Th>
                  <Th className="text-right">Eng. rate</Th>
                  <Th className="text-right">Clicks</Th>
                </tr>
              </thead>
              <tbody>
                {posts.slice(0, 50).map((p) => {
                  const er = engagementRate(p);
                  return (
                    <tr key={p.id} className="hover:bg-subtle/60">
                      <Td className="max-w-[280px]">
                        <span className="flex items-center gap-2">
                          <PlatformIcon platform={p.socialAccount.platform} size="sm" />
                          <span className="truncate">{p.caption || "Untitled"}</span>
                        </span>
                        {p.pillar && <span className="ml-7 text-xs text-muted">{p.pillar.name}</span>}
                      </Td>
                      <Td className="whitespace-nowrap">{FORMAT_LABELS[p.format as Format] ?? p.format}</Td>
                      <Td className="whitespace-nowrap">{formatInZone(p.publishedAt, tz, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</Td>
                      <Td className="text-right tabular">{formatNumber(p.reach)}</Td>
                      <Td className="text-right tabular">{formatNumber(engagements(p))}</Td>
                      <Td className={`text-right tabular ${er !== null && overallEr !== null && er > overallEr * 1.3 ? "font-medium text-success" : ""}`}>{formatPercent(er)}</Td>
                      <Td className="text-right tabular">{formatNumber(p.linkClicks)}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
            {posts.length > 50 && <p className="border-t border-border px-5 py-3 text-xs text-muted">Showing 50 of {posts.length}. Export CSV for the full list.</p>}
          </Card>
          <p className="mt-4 flex items-center gap-1.5 text-xs text-muted">
            <Link2 className="size-3.5" /> Metrics differ by platform (e.g. LinkedIn reports impressions rather than reach for some post types). Missing metrics show as “—” and are never estimated.
          </p>
        </>
      )}
    </>
  );
}
