import { ChartLine, Download, Eye, Heart, Link2, Percent, Send, Users, Info } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { overview, rangeFromParam } from "@/lib/analytics/queries";
import { FORMULAS, aggregateEngagementRate, engagementRate, engagements } from "@/lib/analytics/metrics";
import { FORMAT_LABELS, getPlatform, type Format } from "@/lib/platforms";
import { formatInZone, zoneCity } from "@/lib/time";
import { cn, formatNumber, formatPercent } from "@/lib/utils";
import { PageHeader, Stat, EmptyState, Table, Td, Th } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ButtonLink } from "@/components/ui/button";
import { DataSource, PlatformIcon} from "@/components/domain";
import { TrendChart, CompareBars } from "@/components/charts";
import { RangeLinks } from "@/components/range-links";
import { NavLink } from "@/components/nav-progress";
import { AccountFilter } from "./account-filter";
import { hashtagPerformance } from "@/lib/analytics/hashtags";
import { HashtagInsightsCard } from "@/components/hashtag-insights";

export const metadata = { title: "Results" };

type SP = { range?: string; account?: string; sort?: string };

const SORTS = [
  ["date", "Newest"],
  ["reach", "Reach"],
  ["er", "Engagement rate"],
] as const;

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requireWorkspace("analytics.view");
  const sp = await searchParams;
  const range = rangeFromParam(sp.range, ctx.workspace.timezone);
  const ov = await overview(ctx.workspace.id, range, sp.account ? [sp.account] : undefined);
  const tz = ctx.workspace.timezone;
  const allAccounts = sp.account
    ? await db.socialAccount.findMany({ where: { workspaceId: ctx.workspace.id, connectionStatus: { not: "disconnected" } }, orderBy: { createdAt: "asc" } })
    : ov.accounts;

  const sort = sp.sort === "reach" || sp.sort === "er" ? sp.sort : "date";
  const posts = [...ov.posts].sort((a, b) =>
    sort === "reach" ? (b.reach ?? 0) - (a.reach ?? 0) : sort === "er" ? (engagementRate(b) ?? -1) - (engagementRate(a) ?? -1) : b.publishedAt.getTime() - a.publishedAt.getTime(),
  );
  const overallEr = ov.totals.engagementRate;
  // Shown beside a group's bar; groups under 5 posts are flagged as small samples.
  const groupMeta = (n: number) => `${n} post${n === 1 ? "" : "s"}${n < 5 ? " · small sample" : ""}`;

  // Plain-language explanation of notable changes.
  const notes: string[] = [];
  if (ov.totals.reachChange !== null && Math.abs(ov.totals.reachChange) >= 10) {
    const postDiff = ov.totals.posts - ov.totals.postsPrev;
    notes.push(
      `${ov.labels.reach} is ${ov.totals.reachChange > 0 ? "up" : "down"} ${Math.abs(ov.totals.reachChange).toFixed(0)}% compared with the previous ${range.days} days.` +
        (postDiff !== 0 ? ` You published ${Math.abs(postDiff)} ${postDiff > 0 ? "more" : "fewer"} posts (${ov.totals.posts} vs ${ov.totals.postsPrev}), which is a likely contributor.` : " Posting volume was the same, so content or timing may explain the difference."),
    );
  }
  if (ov.totals.engagementRateChange !== null && Math.abs(ov.totals.engagementRateChange) >= 0.5) {
    const best = ov.byFormat[0];
    notes.push(
      `Engagement rate moved ${ov.totals.engagementRateChange > 0 ? "up" : "down"} ${Math.abs(ov.totals.engagementRateChange).toFixed(1)} percentage points.` +
        (best
          ? ` ${FORMAT_LABELS[best.key as Format] ?? best.key} posts had the highest rate this period (${formatPercent(best.engagementRate)} across ${best.posts} post${best.posts === 1 ? "" : "s"})` +
            (best.posts < 5 ? ", but that is a small sample, so treat it as directional." : ".")
          : ""),
    );
  }

  const qs = new URLSearchParams({ range: String(range.days), ...(sp.account && { account: sp.account }) }).toString();
  const sortHref = (s: string) => `/app/analytics?${new URLSearchParams({ range: String(range.days), ...(sp.account && { account: sp.account }), sort: s })}`;

  // Computed once so the desktop tables and the phone lists can't drift apart.
  const postRows = posts.slice(0, 50).map((p) => {
    const er = engagementRate(p);
    return { p, er, standout: er !== null && overallEr !== null && er > overallEr * 1.3 };
  });
  const accountRows = ov.accounts.map((a) => {
    const ap = ov.posts.filter((p) => p.socialAccountId === a.id);
    const reach = ap.reduce((s, p) => s + (p.reach ?? 0), 0);
    // Only posts with reach count, as in the totals above: a post without reach can't have a rate.
    const er = aggregateEngagementRate(ap);
    return { a, count: ap.length, reach, er };
  });

  return (
    <>
      <PageHeader
        title="Results"
        description="How your accounts and posts are doing, from the platforms you connected. Tap an info icon to see how a number is worked out."
        actions={
          <>
            <AccountFilter accounts={allAccounts.map((a) => ({ id: a.id, label: `${getPlatform(a.platform).name} · ${a.displayName}` }))} value={sp.account ?? ""} />
            <RangeLinks current={range.days} />
            {ov.hasData && (
              <ButtonLink href={`/app/analytics/export?${qs}`} variant="secondary" prefetch={false}>
                <Download /> Export CSV
              </ButtonLink>
            )}
          </>
        }
      />

      {!ov.hasData ? (
        <Card>
          <EmptyState
            icon={ChartLine}
            title={ov.accounts.length ? "No data for this period" : "No connected accounts"}
            description={ov.accounts.length ? "Try a longer date range, or sync your accounts." : "Connect an account to import its analytics. We never show estimated numbers as real results."}
            action={
              ov.accounts.length ? (
                <>
                  {range.days < 90 && (
                    <ButtonLink href={`/app/analytics?${new URLSearchParams({ range: "90", ...(sp.account && { account: sp.account }) })}`}>Show last 90 days</ButtonLink>
                  )}
                  <ButtonLink href="/app/accounts" variant="secondary">
                    Manage accounts
                  </ButtonLink>
                </>
              ) : (
                <ButtonLink href="/app/accounts">Connect an account</ButtonLink>
              )
            }
          />
        </Card>
      ) : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
            <Stat label="Posts published" value={ov.totals.posts} hint={`${ov.totals.postsPrev} in previous ${range.days}d`} icon={Send} />
            <Stat
              label={ov.labels.reach}
              value={formatNumber(ov.totals.reach, { compact: true })}
              delta={ov.totals.reachChange !== null ? { value: ov.totals.reachChange } : null}
              hint={`vs prev. ${range.days}d`}
              tip={ov.labels.reachTip}
              icon={Eye}
            />
            <Stat label="Engagements" value={formatNumber(ov.totals.engagements, { compact: true })} tip={FORMULAS.engagements} icon={Heart} hint="Calculated" />
            <Stat
              label="Engagement rate"
              value={formatPercent(ov.totals.engagementRate)}
              delta={ov.totals.engagementRateChange !== null ? { value: ov.totals.engagementRateChange, unit: "pts" } : null}
              hint={ov.totals.engagementRateChange !== null ? `vs prev. ${range.days}d` : "Calculated, by reach"}
              tip={FORMULAS.engagementRate}
              icon={Percent}
            />
            <Stat
              label="Follower change"
              value={ov.totals.followerChange === null ? "—" : `${ov.totals.followerChange >= 0 ? "+" : ""}${formatNumber(ov.totals.followerChange)}`}
              tip={FORMULAS.followerChange}
              icon={Users}
              hint={ov.totals.followerChange === null ? "Not reported" : `Over ${range.days} days`}
            />
            <Stat
              label="Link clicks"
              value={formatNumber(ov.totals.clicks)}
              delta={ov.totals.clicksChange !== null ? { value: ov.totals.clicksChange } : null}
              hint={ov.totals.clicksChange !== null ? `vs prev. ${range.days}d · platform-reported` : "Platform-reported"}
              icon={Link2}
            />
          </div>

          {notes.length > 0 && (
            <div className="mb-6 flex items-start gap-3 rounded-[24px] bg-surface clay px-4 py-3 text-[13px] shadow-[var(--shadow-card)]">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-info-soft text-info" aria-hidden>
                <Info className="size-3.5" />
              </span>
              <div className="min-w-0 space-y-1 pt-0.5 leading-relaxed text-fg-2">
                <p className="font-medium text-fg">What changed</p>
                {notes.map((n) => (
                  <p key={n}>{n}</p>
                ))}
                <p className="text-xs text-muted">These are observations, not proof of cause.</p>
              </div>
            </div>
          )}

          <Card className="mb-6">
            <CardHeader title="Trends" description={`Daily totals. Reach, ${ov.labels.impressions.toLowerCase()} and followers are platform-reported, on each platform's own days (Instagram's run midnight to midnight Pacific time, LinkedIn's in UTC); engagements are summed from posts published that day in ${zoneCity(tz)} time.`} />
            <CardBody>
              <TrendChart data={ov.trend} metrics={ov.trendMetrics} labels={{ impressions: ov.labels.impressions }} height={260} />
              <DataSource className="mt-4" source="Platform-reported" syncedAt={ov.lastSync} sample={`${ov.accounts.length} account${ov.accounts.length === 1 ? "" : "s"}, ${ov.totals.posts} posts`} />
            </CardBody>
          </Card>

          <div className="mb-6 grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="By format" description="Engagement rate per format. The line marks your overall average." tip={FORMULAS.engagementRate} />
              <CardBody>
                <CompareBars
                  rows={ov.byFormat.map((f) => ({ label: FORMAT_LABELS[f.key as Format] ?? f.key, value: f.engagementRate, meta: groupMeta(f.posts) }))}
                  baseline={overallEr !== null ? { value: overallEr, label: `Overall ${formatPercent(overallEr)}` } : null}
                />
                <p className="mt-4 text-xs text-muted">Groups with fewer than 5 posts are directional only.</p>
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="By content pillar" description="Which themes resonate. Untagged posts are excluded." tip={FORMULAS.engagementRate} />
              <CardBody>
                {ov.byPillar.length === 0 ? (
                  <EmptyState title="No posts tagged with pillars" description="Give posts a theme (under More options when you write a post) to compare topics." className="py-6" />
                ) : (
                  <>
                    <CompareBars
                      rows={ov.byPillar.map((p) => ({ label: p.key, value: p.engagementRate, meta: groupMeta(p.posts), color: ov.posts.find((x) => x.pillar?.name === p.key)?.pillar?.color }))}
                      baseline={overallEr !== null ? { value: overallEr, label: `Overall ${formatPercent(overallEr)}` } : null}
                    />
                    <p className="mt-4 text-xs text-muted">Groups with fewer than 5 posts are directional only.</p>
                  </>
                )}
              </CardBody>
            </Card>
          </div>

          <HashtagInsightsCard result={hashtagPerformance(ov.posts)} />

          <Card className="mb-6">
            <CardHeader title="Accounts" description="Per-account summary for this period. Post reach adds up each post's reach, so it can differ from the reach total above." />
            <div className="hidden md:block">
              <Table>
                <thead>
                  <tr>
                    <Th>Account</Th>
                    <Th className="text-right">Posts</Th>
                    <Th className="text-right">Post reach</Th>
                    <Th className="text-right">Engagement rate</Th>
                  </tr>
                </thead>
                <tbody>
                  {accountRows.map(({ a, count, reach, er }) => (
                    <tr key={a.id}>
                      <Td>
                        <span className="flex items-center gap-2 whitespace-nowrap">
                          <PlatformIcon platform={a.platform} size="sm" /> {a.displayName}
                        </span>
                        <p className="mt-1 ml-7 max-w-md text-xs leading-relaxed text-muted">{getPlatform(a.platform).analyticsNotes}</p>
                      </Td>
                      <Td className="text-right align-top tabular">{count}</Td>
                      <Td className="text-right align-top tabular">{formatNumber(reach)}</Td>
                      <Td className="text-right align-top tabular">{formatPercent(er)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            {/* Phones: stacked rows so every number is visible without a sideways scroll. */}
            <ul className="divide-y divide-border border-t border-border md:hidden">
              {accountRows.map(({ a, count, reach, er }) => (
                <li key={a.id} className="px-5 py-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <PlatformIcon platform={a.platform} size="sm" />
                    <span className="truncate text-sm font-medium text-fg">{a.displayName}</span>
                   
                  </div>
                  <p className="mt-1 ml-7 text-xs leading-relaxed text-muted">{getPlatform(a.platform).analyticsNotes}</p>
                  <dl className="mt-2 ml-7 grid grid-cols-3 gap-2 text-xs">
                    <div className="min-w-0">
                      <dt className="text-muted">Posts</dt>
                      <dd className="tabular text-fg">{count}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-muted">Post reach</dt>
                      <dd className="tabular text-fg">{formatNumber(reach)}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-muted">Eng. rate</dt>
                      <dd className="tabular text-fg">{formatPercent(er)}</dd>
                    </div>
                  </dl>
                </li>
              ))}
            </ul>
          </Card>

          <Card className="overflow-hidden">
            <CardHeader
              title="Posts"
              description={`${posts.length} posts in this period. Rates in green are more than 30% above your overall engagement rate.`}
              action={
                <div role="group" aria-label="Sort posts" className="inline-flex items-center gap-0.5 rounded-2xl border border-border bg-subtle p-0.5">
                  {SORTS.map(([k, l]) => (
                    <NavLink
                      key={k}
                      href={sortHref(k)}
                      scroll={false}
                      aria-current={sort === k ? "true" : undefined}
                      className={cn(
                        "inline-flex h-[26px] items-center rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors",
                        sort === k ? "bg-surface text-fg shadow-[var(--shadow-card)]" : "text-muted hover:text-fg",
                      )}
                    >
                      {l}
                    </NavLink>
                  ))}
                </div>
              }
            />
            <div className="hidden md:block">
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
                  {postRows.map(({ p, er, standout }) => (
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
                      <Td className={cn("text-right tabular", standout && "font-medium text-success")}>{formatPercent(er)}</Td>
                      <Td className="text-right tabular">{formatNumber(p.linkClicks)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            <ul className="divide-y divide-border border-t border-border md:hidden">
              {postRows.map(({ p, er, standout }) => (
                <li key={p.id} className="px-5 py-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <PlatformIcon platform={p.socialAccount.platform} size="sm" />
                    <span className="truncate text-sm font-medium text-fg">{p.caption || "Untitled"}</span>
                  </div>
                  <p className="mt-0.5 ml-7 text-xs text-muted">
                    {FORMAT_LABELS[p.format as Format] ?? p.format} · {formatInZone(p.publishedAt, tz, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                    {p.pillar && <> · {p.pillar.name}</>}
                  </p>
                  <dl className="mt-2 ml-7 grid grid-cols-4 gap-2 text-xs">
                    <div className="min-w-0">
                      <dt className="text-muted">Reach</dt>
                      <dd className="tabular text-fg">{formatNumber(p.reach)}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-muted">
                        <span aria-hidden>Eng.</span>
                        <span className="sr-only">Engagements</span>
                      </dt>
                      <dd className="tabular text-fg">{formatNumber(engagements(p))}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-muted">
                        <span aria-hidden>Eng. rate</span>
                        <span className="sr-only">Engagement rate</span>
                      </dt>
                      <dd className={cn("tabular text-fg", standout && "font-medium text-success")}>{formatPercent(er)}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-muted">Clicks</dt>
                      <dd className="tabular text-fg">{formatNumber(p.linkClicks)}</dd>
                    </div>
                  </dl>
                </li>
              ))}
            </ul>
            {posts.length > 50 && <p className="border-t border-border px-5 py-3 text-xs text-muted">Showing 50 of {posts.length}. Export CSV for the full list.</p>}
          </Card>
          <p className="mt-4 flex items-start gap-1.5 text-xs text-muted">
            <Info className="mt-px size-3.5 shrink-0" aria-hidden /> Metrics differ by platform (e.g. LinkedIn reports impressions rather than reach for some post types, and Instagram reports views in place of impressions). Periods are counted in whole days in your workspace’s time zone, today included. Missing metrics show as “—” and are never estimated.
          </p>
        </>
      )}
    </>
  );
}
