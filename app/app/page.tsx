import Link from "next/link";
import {
  AlertTriangle, ArrowRight, CalendarDays, CheckCircle2, Circle, Clock, Eye, Heart, Link2, Plug, Send, ShieldAlert, Sparkles, TrendingUp, Users, WandSparkles,
} from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { overview, rangeFromParam, bestTimeFor } from "@/lib/analytics/queries";
import { FORMULAS, engagementRate } from "@/lib/analytics/metrics";
import { WINDOWS } from "@/lib/analytics/best-time";
import { growthAdvice } from "@/lib/analytics/advisor";
import { GrowthAdvisorCard } from "@/components/growth-advisor";
import { parseJson } from "@/lib/json";
import { FORMAT_LABELS, type Format } from "@/lib/platforms";
import { formatInZone, localTimeTag, postZone, timeZoneLabelFor } from "@/lib/time";
import { formatNumber, formatPercent } from "@/lib/utils";
import { PageHeader, Stat, EmptyState, Progress, Notice } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ButtonLink } from "@/components/ui/button";
import { DataSource, PlatformIcon, PriorityBadge, StatusBadge, ConfidenceBadge, EffortBadge } from "@/components/domain";
import { LocalTimeTag } from "@/components/local-time-tag";
import { TrendChart } from "@/components/charts";
import { RangeLinks } from "@/components/range-links";
import { CreateShortcuts } from "@/components/create-options";

export const metadata = { title: "Home" };

function greeting(tz: string) {
  const h = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ range?: string; denied?: string }> }) {
  const ctx = await requireWorkspace();
  const sp = await searchParams;
  const ws = ctx.workspace.id;
  const tz = ctx.workspace.timezone;
  const range = rangeFromParam(sp.range, tz);

  const [ov, best, upcoming, recs, auditCount, contentCount, brand, leads] = await Promise.all([
    overview(ws, range),
    bestTimeFor(ws, { timeZone: tz }),
    db.contentItem.findMany({
      where: { workspaceId: ws, scheduledAt: { gte: new Date() }, status: { in: ["idea", "draft", "review", "approved", "scheduled"] } },
      include: { socialAccount: { select: { platform: true, timezone: true } } },
      orderBy: { scheduledAt: "asc" },
      take: 6,
    }),
    db.recommendation.findMany({ where: { workspaceId: ws, status: { in: ["new", "accepted"] } }, orderBy: [{ createdAt: "desc" }], take: 20 }),
    db.auditReport.count({ where: { workspaceId: ws } }),
    db.contentItem.count({ where: { workspaceId: ws } }),
    db.brandProfile.findUnique({ where: { workspaceId: ws } }),
    db.lead.count({ where: { workspaceId: ws, createdAt: { gte: range.from } } }),
  ]);
  const connected = ov.accounts.filter((a) => a.connectionStatus === "connected");
  const warnings = ov.accounts.filter((a) => ["expired", "revoked", "error"].includes(a.connectionStatus));
  const order = { high: 0, medium: 1, low: 2 } as Record<string, number>;
  const topRecs = recs.sort((a, b) => (order[a.priority] ?? 1) - (order[b.priority] ?? 1)).slice(0, 4);
  const recentPosts = ov.posts.slice(0, 5);
  const toAdvisorPost = (p: (typeof ov.posts)[number]) => ({ ...p, pillar: p.pillar?.name ?? null });
  const advice = growthAdvice({
    days: range.days,
    posts: ov.posts.map(toAdvisorPost),
    prevPosts: ov.prevPosts.map(toAdvisorPost),
    bestTime: best.status === "ok" ? (best.recommendations[0] ?? null) : null,
    formatLabel: (f) => FORMAT_LABELS[f as Format] ?? f,
  });

  const setup = [
    { done: !!brand?.audienceDescription, label: "Complete your brand profile", href: "/app/brand" },
    { done: ov.accounts.length > 0, label: "Connect a social account", href: "/app/accounts" },
    { done: auditCount > 0, label: "Run your first account check-up", href: "/app/audit" },
    { done: contentCount > 0, label: "Create your first post", href: "/app/create" },
  ];
  const setupDone = setup.filter((s) => s.done).length;
  const sourceLabel = "Connected platforms (platform-reported)";

  return (
    <>
      <PageHeader
        title={`${greeting(tz)}, ${ctx.user.name.split(" ")[0]}`}
        description={`Here's how ${ctx.workspace.name} is doing over the last ${range.days} days.`}
        actions={
          <>
            <RangeLinks current={range.days} />
            <ButtonLink href="/app/create">
              <WandSparkles /> Create
            </ButtonLink>
          </>
        }
      />

      {sp.denied && (
        <Notice tone="warning" icon={ShieldAlert} role="alert" title="Your role doesn't have access to that page.">
          Ask a workspace admin if you need it.
        </Notice>
      )}

      {warnings.length > 0 && (
        // Flex gap rather than space-y, so each notice's mb-0 isn't fighting the stack's margins.
        <div className="mb-6 flex flex-col gap-3">
          {warnings.map((a) => (
            <Notice
              key={a.id}
              tone="warning"
              icon={AlertTriangle}
              title={a.displayName}
              className="mb-0"
              action={
                <ButtonLink href="/app/accounts" size="sm" variant="secondary">
                  Reconnect
                </ButtonLink>
              }
            >
              needs attention: {a.lastError?.replace(/\.\s*$/, "") ?? "access expired"}. Scheduled posts won't publish until it's reconnected.
            </Notice>
          ))}
        </div>
      )}

      {ctx.can("content.create") && (
        <section aria-label="Create" className="mb-6">
          <CreateShortcuts />
        </section>
      )}

      {setupDone < setup.length && (
        <Card className="mb-6">
          <div className="flex flex-col gap-5 p-5 md:flex-row md:items-center">
            <div className="md:w-64">
              <p className="text-[15px] font-semibold">Finish setting up</p>
              <p className="mt-0.5 text-[13px] text-muted">
                {setupDone} of {setup.length} done. Each step makes recommendations more useful.
              </p>
              <Progress value={(setupDone / setup.length) * 100} label="Setup progress" valueText={`${setupDone} of ${setup.length} steps done`} className="mt-3" />
            </div>
            <ul className="grid flex-1 gap-2 sm:grid-cols-2">
              {setup.map((s) => (
                <li key={s.label}>
                  <Link href={s.href} className="flex items-center gap-2.5 rounded-2xl border border-border px-3 py-2.5 text-sm transition-colors hover:border-border-strong hover:bg-subtle">
                    {s.done ? <CheckCircle2 className="size-4 shrink-0 text-success" aria-label="Done" /> : <Circle className="size-4 shrink-0 text-faint" aria-hidden />}
                    <span className={s.done ? "text-muted" : "font-medium text-fg"}>{s.label}</span>
                    {!s.done && <ArrowRight className="ml-auto size-3.5 shrink-0 text-faint" aria-hidden />}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      )}

      {ov.accounts.length === 0 ? (
        <Card className="mb-6">
          <EmptyState
            icon={Plug}
            title="Connect an account to see your numbers"
            description="Once an account is connected we import its available analytics. We never show estimated numbers as if they were real."
            action={<ButtonLink href="/app/accounts">Connect an account</ButtonLink>}
          />
        </Card>
      ) : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
            <Stat label="Connected accounts" value={connected.length} hint={warnings.length ? `${warnings.length} need attention` : "All healthy"} icon={Plug} />
            <Stat
              label="Posts published"
              value={formatNumber(ov.totals.posts)}
              hint={`${ov.totals.postsPrev} in previous ${range.days}d`}
              icon={Send}
            />
            <Stat label={ov.labels.reach} value={formatNumber(ov.totals.reach, { compact: true })} delta={ov.totals.reachChange !== null ? { value: ov.totals.reachChange } : null} hint={`vs previous ${range.days}d`} tip={ov.labels.reachTip} icon={Eye} />
            <Stat
              label="Engagement rate"
              value={formatPercent(ov.totals.engagementRate)}
              delta={ov.totals.engagementRateChange !== null ? { value: ov.totals.engagementRateChange, unit: "pts" } : null}
              hint={ov.totals.engagementRateChange !== null ? `vs previous ${range.days}d` : "by reach"}
              tip={FORMULAS.engagementRate}
              icon={Heart}
            />
            <Stat
              label="Follower change"
              value={ov.totals.followerChange === null ? "—" : `${ov.totals.followerChange >= 0 ? "+" : ""}${formatNumber(ov.totals.followerChange)}`}
              hint={ov.totals.followerChange === null ? "Not reported" : `${range.days} days`}
              tip={FORMULAS.followerChange}
              icon={Users}
            />
            <Stat
              label={ctx.can("revenue.manage") ? "Clicks · leads" : "Link clicks"}
              value={
                ctx.can("revenue.manage") ? (
                  <>
                    {formatNumber(ov.totals.clicks)}
                    <span className="ml-1.5 text-[13px] font-medium tracking-normal text-muted">
                      · {leads} {leads === 1 ? "lead" : "leads"}
                    </span>
                  </>
                ) : (
                  formatNumber(ov.totals.clicks)
                )
              }
              delta={ov.totals.clicksChange !== null ? { value: ov.totals.clicksChange } : null}
              hint="Clicks from platform data"
              icon={Link2}
            />
          </div>

          <GrowthAdvisorCard advice={advice} days={range.days} />

          <div className="mb-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Performance trend" description="Daily totals across connected accounts." />
              <CardBody>
                {ov.trend.length > 1 ? (
                  <TrendChart data={ov.trend} metrics={ov.trendMetrics} labels={{ impressions: ov.labels.impressions }} />
                ) : (
                  <EmptyState icon={TrendingUp} title="No daily data yet" description="Trends appear after the first sync imports daily metrics." />
                )}
                <DataSource className="mt-4" source={sourceLabel} syncedAt={ov.lastSync} />
              </CardBody>
            </Card>

            {/* The day's main to-do list: a brand accent line sets it apart from the data cards. */}
            <Card className="relative overflow-hidden before:absolute before:inset-x-0 before:top-0 before:h-[3px] before:bg-brand-gradient">
              <CardHeader
                title="Your next best actions"
                description="Prioritised from your audit and analytics."
                action={
                  <ButtonLink href="/app/plan" variant="link" size="sm">
                    View plan
                  </ButtonLink>
                }
              />
              <CardBody>
                {topRecs.length === 0 ? (
                  <EmptyState
                    icon={Sparkles}
                    title="No recommendations yet"
                    description="Run an audit to get specific, evidence-based actions."
                    action={<ButtonLink href="/app/audit" size="sm" variant="secondary">Run audit</ButtonLink>}
                    className="py-6"
                  />
                ) : (
                  <ul className="space-y-3">
                    {topRecs.map((r) => (
                      <li key={r.id}>
                        <Link href={`/app/plan?status=${r.status}`} className="block rounded-2xl border border-border p-3 transition-colors hover:border-border-strong hover:bg-subtle">
                          <div className="mb-1.5 flex flex-wrap gap-1.5">
                            <PriorityBadge level={r.priority} />
                            <EffortBadge level={r.effort} />
                          </div>
                          <p className="text-sm font-medium text-fg">{r.title}</p>
                          <p className="mt-0.5 line-clamp-2 text-xs text-muted">{parseJson<string[]>(r.evidenceJson, [])[0] ?? r.description}</p>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>
          </div>
        </>
      )}

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
        <Card>
          <CardHeader
            title="Upcoming content"
            description={`Times in ${timeZoneLabelFor(tz, upcoming.map((u) => u.scheduledAt!))}`}
            action={
              <ButtonLink href="/app/calendar" variant="link" size="sm">
                Calendar
              </ButtonLink>
            }
          />
          <CardBody>
            {upcoming.length === 0 ? (
              <EmptyState icon={CalendarDays} title="Nothing planned yet" description="Plan a week of posts to stay consistent." action={<ButtonLink href="/app/create" size="sm" variant="secondary">Create a post</ButtonLink>} className="py-6" />
            ) : (
              <ul className="divide-y divide-border">
                {upcoming.map((u) => (
                  <li key={u.id}>
                    <Link href={`/app/studio/${u.id}`} className="flex items-center gap-3 py-2.5 hover:opacity-80">
                      {u.socialAccount ? <PlatformIcon platform={u.socialAccount.platform} size="sm" /> : <span className="size-5 rounded bg-subtle" />}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm text-fg">{u.title || u.hook || "Untitled post"}</p>
                        <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
                          {formatInZone(u.scheduledAt!, tz, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                          {/* A post whose account is in another zone also shows the time its audience sees. */}
                          <LocalTimeTag tag={localTimeTag(u.scheduledAt!, postZone(u.socialAccount, tz), tz)} />
                        </p>
                      </div>
                      <StatusBadge status={u.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Best time to post"
            tip="Estimated from your own posts' performance by weekday and time window. Not a guarantee."
            action={
              <ButtonLink href="/app/best-time" variant="link" size="sm">
                Details
              </ButtonLink>
            }
          />
          <CardBody>
            {!best || best.status !== "ok" ? (
              <EmptyState icon={Clock} title="Not enough data yet" description={best?.explanation ?? "Connect an account and publish a few posts at different times."} className="py-6" />
            ) : (
              <ul className="space-y-3">
                {best.recommendations.map((r, i) => (
                  <li key={r.label} className="flex items-start gap-3">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-xs font-semibold text-primary">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      {/* The confidence badge drops under the time when the column is narrow (tablet two-up). */}
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                        <p className="text-sm font-medium">
                          {["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][r.day]}, {WINDOWS[r.window]!.label}
                        </p>
                        <ConfidenceBadge level={r.confidence} />
                      </div>
                      <p className="mt-0.5 text-xs text-muted">
                        {r.index.toFixed(2)}× typical engagement · {r.samples} posts
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card className="md:col-span-2 xl:col-span-1">
          <CardHeader
            title="Recent post results"
            description="Reach and engagement rate per post, latest first"
            tip={`Reach: ${FORMULAS.reach}. Engagement rate: (${FORMULAS.engagements}) ÷ reach × 100.`}
            action={
              <ButtonLink href="/app/analytics" variant="link" size="sm">
                Analytics
              </ButtonLink>
            }
          />
          <CardBody>
            {recentPosts.length === 0 ? (
              <EmptyState icon={Send} title="No published posts in this period" className="py-6" />
            ) : (
              <ul className="divide-y divide-border">
                {recentPosts.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 py-2.5">
                    <PlatformIcon platform={p.socialAccount.platform} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-fg" title={p.caption || "Untitled"}>
                        {p.caption || "Untitled"}
                      </p>
                      <p className="text-xs text-muted">
                        {FORMAT_LABELS[p.format as Format] ?? p.format} · {formatInZone(p.publishedAt, tz, { day: "numeric", month: "short" })}
                      </p>
                    </div>
                    <div className="shrink-0 text-right text-xs whitespace-nowrap">
                      <p className="font-medium text-fg tabular">
                        {formatNumber(p.reach, { compact: true })} <span className="font-normal text-muted">reach</span>
                      </p>
                      <p className="text-muted tabular">{formatPercent(engagementRate(p))} eng.</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
    </>
  );
}
