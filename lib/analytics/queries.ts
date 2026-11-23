import "server-only";
import { db } from "@/lib/db";
import { toJson, stringList } from "@/lib/json";
import { aggregateEngagementRate, engagements, groupBy, percentChange, sum } from "@/lib/analytics/metrics";
import { computeBestTimes, type Metric } from "@/lib/analytics/best-time";
import { runAudit } from "@/lib/analytics/audit";
import { postZone } from "@/lib/time";

export type Range = { from: Date; to: Date; days: number };

export function rangeFromParam(param: string | undefined, now = new Date()): Range {
  const days = [7, 30, 90].includes(Number(param)) ? Number(param) : 30;
  const to = now;
  return { from: new Date(to.getTime() - days * 86400_000), to, days };
}

export async function loadPosts(workspaceId: string, opts: { accountIds?: string[]; from?: Date; to?: Date }) {
  return db.platformPost.findMany({
    where: {
      workspaceId,
      ...(opts.accountIds && { socialAccountId: { in: opts.accountIds } }),
      publishedAt: { gte: opts.from, lte: opts.to },
    },
    // The account's own zone (null: follows the workspace's): best times read each post in it.
    include: { pillar: { select: { name: true, color: true } }, socialAccount: { select: { platform: true, username: true, isDemo: true, timezone: true } } },
    orderBy: { publishedAt: "desc" },
  });
}

/** Workspace overview for a period, compared with the previous period of equal length. */
export async function overview(workspaceId: string, range: Range, accountIds?: string[]) {
  const accounts = await db.socialAccount.findMany({
    where: { workspaceId, connectionStatus: { not: "disconnected" }, ...(accountIds && { id: { in: accountIds } }) },
    orderBy: { createdAt: "asc" },
  });
  const ids = accounts.map((a) => a.id);
  const prevFrom = new Date(range.from.getTime() - range.days * 86400_000);
  const [posts, prevPosts, days] = await Promise.all([
    loadPosts(workspaceId, { accountIds: ids, from: range.from, to: range.to }),
    loadPosts(workspaceId, { accountIds: ids, from: prevFrom, to: range.from }),
    db.accountMetricDaily.findMany({ where: { workspaceId, socialAccountId: { in: ids }, date: { gte: prevFrom, lte: range.to } }, orderBy: { date: "asc" } }),
  ]);
  const cur = days.filter((d) => d.date >= range.from);
  const prev = days.filter((d) => d.date < range.from);

  const followerChange = (rows: typeof days) => {
    let total = 0;
    let any = false;
    for (const id of ids) {
      const r = rows.filter((d) => d.socialAccountId === id && d.followers !== null);
      if (r.length > 1) {
        total += r[r.length - 1]!.followers! - r[0]!.followers!;
        any = true;
      }
    }
    return any ? total : null;
  };

  const reachDaily = sum(cur, (d) => d.reach);
  const reachPrev = sum(prev, (d) => d.reach);
  const clicks = sum(cur, (d) => d.linkClicks);
  const clicksPrev = sum(prev, (d) => d.linkClicks);
  const er = aggregateEngagementRate(posts);
  const erPrev = aggregateEngagementRate(prevPosts);

  // Accounts whose platform reports engagements per day (e.g. LinkedIn profiles) use those totals;
  // others use engagements summed from their posts. Never both, so nothing is double counted.
  const dailyEngagementAccounts = new Set(cur.filter((d) => d.engagements !== null).map((d) => d.socialAccountId));

  // Daily trend (sum across accounts)
  const trendMap = new Map<string, { date: string; reach: number; impressions: number; engagements: number; followers: number }>();
  for (const d of cur) {
    const key = d.date.toISOString().slice(0, 10);
    const t = trendMap.get(key) ?? { date: key, reach: 0, impressions: 0, engagements: 0, followers: 0 };
    t.reach += d.reach ?? 0;
    t.impressions += d.impressions ?? 0;
    t.followers += d.followers ?? 0;
    if (dailyEngagementAccounts.has(d.socialAccountId)) t.engagements += d.engagements ?? 0;
    trendMap.set(key, t);
  }
  for (const p of posts) {
    if (dailyEngagementAccounts.has(p.socialAccountId)) continue;
    const key = p.publishedAt.toISOString().slice(0, 10);
    const t = trendMap.get(key);
    if (t) t.engagements += engagements(p);
  }
  const trend = [...trendMap.values()].sort((a, b) => a.date.localeCompare(b.date));

  const lastSync = accounts.reduce<Date | null>((m, a) => (a.lastSyncAt && (!m || a.lastSyncAt > m) ? a.lastSyncAt : m), null);
  return {
    accounts,
    hasDemo: accounts.some((a) => a.isDemo),
    hasData: posts.length > 0 || cur.length > 0,
    lastSync,
    posts,
    prevPosts,
    totals: {
      posts: posts.length,
      postsPrev: prevPosts.length,
      reach: reachDaily || sum(posts, (p) => p.reach),
      reachChange: percentChange(reachDaily, reachPrev),
      engagements:
        sum(posts.filter((p) => !dailyEngagementAccounts.has(p.socialAccountId)), engagements) +
        sum(cur.filter((d) => dailyEngagementAccounts.has(d.socialAccountId)), (d) => d.engagements),
      impressions: sum(cur, (d) => d.impressions) || sum(posts, (p) => p.impressions),
      engagementRate: er,
      engagementRateChange: er !== null && erPrev !== null ? er - erPrev : null,
      followerChange: followerChange(cur),
      followerChangePrev: followerChange(prev),
      clicks,
      clicksChange: percentChange(clicks, clicksPrev),
    },
    trend,
    /** Trend series that actually have data, so charts never show an all-zero line as if it were measured. */
    trendMetrics: (["reach", "impressions", "engagements", "followers"] as const).filter((m) => trend.some((t) => t[m] > 0)),
    byFormat: groupBy(posts, (p) => p.format),
    byPillar: groupBy(posts, (p) => p.pillar?.name ?? null),
  };
}

/**
 * Best posting windows from the last 180 days. Each post is read in its own account's zone, so pooled
 * windows mean each account's local time; `timeZone` is the workspace's, for accounts that follow it.
 */
export async function bestTimeFor(workspaceId: string, opts: { accountIds?: string[]; metric?: Metric; format?: string; timeZone: string }) {
  const posts = await loadPosts(workspaceId, { accountIds: opts.accountIds, from: new Date(Date.now() - 180 * 86400_000) });
  const filtered = opts.format ? posts.filter((p) => p.format === opts.format) : posts;
  return computeBestTimes(filtered, { timeZone: opts.timeZone, metric: opts.metric });
}

/** Runs and stores an audit for one account, then syncs recommendations from its opportunities. */
export async function auditAccount(workspaceId: string, socialAccountId: string) {
  const account = await db.socialAccount.findFirstOrThrow({ where: { id: socialAccountId, workspaceId }, include: { workspace: { select: { timezone: true } } } });
  const [brand, posts, days] = await Promise.all([
    db.brandProfile.findUnique({ where: { workspaceId } }),
    loadPosts(workspaceId, { accountIds: [account.id], from: new Date(Date.now() - 90 * 86400_000) }),
    db.accountMetricDaily.findMany({ where: { socialAccountId: account.id, date: { gte: new Date(Date.now() - 90 * 86400_000) } } }),
  ]);
  const bestTime = computeBestTimes(posts, { timeZone: postZone(account, account.workspace.timezone) });
  const result = runAudit({
    platform: account.platform,
    posts: posts.map((p) => ({ ...p, pillarName: p.pillar?.name ?? null })),
    days,
    brand: {
      website: brand?.website ?? "",
      ctaPreferences: stringList(brand?.ctaPreferences),
      offers: brand?.offers ?? "",
      audienceDescription: brand?.audienceDescription ?? "",
    },
    bestTime,
  });
  const report = await db.auditReport.create({
    data: {
      workspaceId,
      socialAccountId: account.id,
      overallScore: result.overallScore,
      reportJson: toJson({ summary: result.summary, findings: result.findings, periodDays: result.periodDays, postCount: result.postCount }),
      scoreComponents: toJson(result.components),
      dataCoverage: toJson(result.coverage),
      source: account.isDemo ? "demo" : "platform",
    },
  });
  for (const f of result.findings.filter((x) => x.kind === "opportunity")) {
    const dedupeKey = `${account.id}:${f.key}`;
    const existing = await db.recommendation.findUnique({ where: { workspaceId_dedupeKey: { workspaceId, dedupeKey } } });
    const data = {
      title: f.title,
      description: f.action,
      evidenceJson: toJson(f.evidence),
      expectedImpact: f.expectedImpact,
      nextStep: f.action,
      priority: f.priority,
      effort: f.effort,
      confidence: f.confidence,
      category: f.category,
      socialAccountId: account.id,
      source: "audit",
    };
    if (!existing) await db.recommendation.create({ data: { ...data, workspaceId, dedupeKey } });
    // Refresh evidence on open items; never resurrect dismissed/completed ones.
    else if (existing.status === "new" || existing.status === "accepted") await db.recommendation.update({ where: { id: existing.id }, data });
  }
  return report;
}
