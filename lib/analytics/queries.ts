import "server-only";
import { db } from "@/lib/db";
import { toJson, stringList } from "@/lib/json";
import { aggregateEngagementRate, engagements, groupBy, impressionsLabel, percentChange, reachLabel, reachTip, sum, type ReachKind } from "@/lib/analytics/metrics";
import { computeBestTimes, type Metric } from "@/lib/analytics/best-time";
import { runAudit } from "@/lib/analytics/audit";
import { addDaysKey, dayKey, postZone, zonedWallTimeToUtc } from "@/lib/time";

/**
 * A period of whole calendar days in the workspace's zone. `fromDay`..`toDay` are its first and last
 * local dates; `from`/`to` are the same period as instants (`to` is exclusive: now for a period that
 * includes today, otherwise the local midnight after `toDay`).
 */
export type Range = { from: Date; to: Date; days: number; fromDay: string; toDay: string; timeZone: string };

const localMidnight = (day: string, timeZone: string) => zonedWallTimeToUtc(`${day}T00:00`, timeZone);
/** A platform's daily row is stored at 00:00 UTC of the date the platform gave it. */
const dayRowDate = (day: string) => new Date(`${day}T00:00:00Z`);
const rowDay = (date: Date) => date.toISOString().slice(0, 10);

/** `days` whole local days starting on `fromDay` in `timeZone`. With `now`, the period stops there if it hasn't finished yet. */
export function rangeOfDays(fromDay: string, days: number, timeZone: string, now?: Date): Range {
  const from = localMidnight(fromDay, timeZone);
  const end = localMidnight(addDaysKey(fromDay, days), timeZone);
  return { from, to: now && now < end ? now : end, days, fromDay, toDay: addDaysKey(fromDay, days - 1), timeZone };
}

/**
 * "Last 7/30/90 days" for a workspace: today in its zone and the days before it, so the period starts
 * at a local midnight (not at this time of day N×24 hours ago, and not at a UTC midnight).
 */
export function rangeFromParam(param: string | undefined, timeZone: string, now = new Date()): Range {
  const days = [7, 30, 90].includes(Number(param)) ? Number(param) : 30;
  return rangeOfDays(addDaysKey(dayKey(now, timeZone), -(days - 1)), days, timeZone, now);
}

/** The same number of whole local days, ending where `range` starts. */
export function previousRange(range: Range): Range {
  return rangeOfDays(addDaysKey(range.fromDay, -range.days), range.days, range.timeZone);
}

/** Posts published from `from` up to, not including, `to`. */
export async function loadPosts(workspaceId: string, opts: { accountIds?: string[]; from?: Date; to?: Date }) {
  return db.platformPost.findMany({
    where: {
      workspaceId,
      ...(opts.accountIds && { socialAccountId: { in: opts.accountIds } }),
      publishedAt: { gte: opts.from, lt: opts.to },
    },
    // The account's own zone (null: follows the workspace's): best times read each post in it.
    include: { pillar: { select: { name: true, color: true } }, socialAccount: { select: { platform: true, username: true, isDemo: true, timezone: true } } },
    orderBy: { publishedAt: "desc" },
  });
}

/**
 * Workspace overview for a period, compared with the previous period of the same number of days.
 *
 * Posts are placed by when they were published, read in the workspace's zone (`range.timeZone`): both
 * the period's edges and the day a post's engagements land on in the trend. Daily account rows can't be
 * moved that way: each platform cuts its own days (Instagram at midnight Pacific time, LinkedIn at
 * midnight UTC) and reports one number per day, so a row keeps the date its platform gave it and the
 * period takes the rows dated `fromDay`..`toDay`, the workspace's own dates.
 */
export async function overview(workspaceId: string, range: Range, accountIds?: string[]) {
  const accounts = await db.socialAccount.findMany({
    where: { workspaceId, connectionStatus: { not: "disconnected" }, ...(accountIds && { id: { in: accountIds } }) },
    orderBy: { createdAt: "asc" },
  });
  const ids = accounts.map((a) => a.id);
  const before = previousRange(range);
  const [posts, prevPosts, days] = await Promise.all([
    loadPosts(workspaceId, { accountIds: ids, from: range.from, to: range.to }),
    loadPosts(workspaceId, { accountIds: ids, from: before.from, to: before.to }),
    db.accountMetricDaily.findMany({
      where: { workspaceId, socialAccountId: { in: ids }, date: { gte: dayRowDate(before.fromDay), lte: dayRowDate(range.toDay) } },
      orderBy: { date: "asc" },
    }),
  ]);
  const cur = days.filter((d) => rowDay(d.date) >= range.fromDay);
  const prev = days.filter((d) => rowDay(d.date) < range.fromDay);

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

  // Each day's reach is unique people that day; added up over days (and accounts) it counts someone
  // once per day they were reached. No platform total for the whole period is stored, so the sum is
  // shown under a name that says what it is (labels.reach), never as unique reach.
  const reachDaily = sum(cur, (d) => d.reach);
  const reachPrev = sum(prev, (d) => d.reach);
  const reachPosts = sum(posts, (p) => p.reach);
  const reachKind: ReachKind = reachDaily ? "daily" : reachPosts ? "posts" : "none";
  const reachDays = new Set(cur.filter((d) => d.reach !== null).map((d) => rowDay(d.date))).size;
  const clicks = sum(cur, (d) => d.linkClicks);
  const clicksPrev = sum(prev, (d) => d.linkClicks);
  const er = aggregateEngagementRate(posts);
  const erPrev = aggregateEngagementRate(prevPosts);

  // Whose numbers fill the impressions figures: Instagram's are views (it retired impressions in 2025).
  const platformOf = new Map(accounts.map((a) => [a.id, a.platform]));
  const impressionsDaily = sum(cur, (d) => d.impressions);
  const impressionsFrom = impressionsDaily
    ? cur.filter((d) => d.impressions !== null).map((d) => platformOf.get(d.socialAccountId) ?? "")
    : posts.filter((p) => p.impressions !== null).map((p) => p.socialAccount.platform);

  // Accounts whose platform reports engagements per day (e.g. LinkedIn profiles) use those totals;
  // others use engagements summed from their posts. Never both, so nothing is double counted.
  const dailyEngagementAccounts = new Set(cur.filter((d) => d.engagements !== null).map((d) => d.socialAccountId));

  // Daily trend (sum across accounts): a row under its platform's date, a post under its local date in the workspace's zone.
  const trendMap = new Map<string, { date: string; reach: number; impressions: number; engagements: number; followers: number }>();
  for (const d of cur) {
    const key = rowDay(d.date);
    const t = trendMap.get(key) ?? { date: key, reach: 0, impressions: 0, engagements: 0, followers: 0 };
    t.reach += d.reach ?? 0;
    t.impressions += d.impressions ?? 0;
    t.followers += d.followers ?? 0;
    if (dailyEngagementAccounts.has(d.socialAccountId)) t.engagements += d.engagements ?? 0;
    trendMap.set(key, t);
  }
  for (const p of posts) {
    if (dailyEngagementAccounts.has(p.socialAccountId)) continue;
    const t = trendMap.get(dayKey(p.publishedAt, range.timeZone));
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
      /** Daily reach added up over the period's days and accounts ("daily"), or each post's reach added up ("posts"). Never unique people. */
      reach: reachDaily || reachPosts,
      reachKind,
      /** Average of the daily figures over the days that have one; null unless `reachKind` is "daily". */
      reachPerDay: reachKind === "daily" && reachDays ? Math.round(reachDaily / reachDays) : null,
      reachChange: percentChange(reachDaily, reachPrev),
      engagements:
        sum(posts.filter((p) => !dailyEngagementAccounts.has(p.socialAccountId)), engagements) +
        sum(cur.filter((d) => dailyEngagementAccounts.has(d.socialAccountId)), (d) => d.engagements),
      impressions: impressionsDaily || sum(posts, (p) => p.impressions),
      engagementRate: er,
      engagementRateChange: er !== null && erPrev !== null ? er - erPrev : null,
      followerChange: followerChange(cur),
      followerChangePrev: followerChange(prev),
      clicks,
      clicksChange: percentChange(clicks, clicksPrev),
    },
    /** Honest names for the figures above: what the reach total adds up, and whether "impressions" holds Instagram views. */
    labels: { reach: reachLabel(reachKind), reachTip: reachTip(reachKind), impressions: impressionsLabel(impressionsFrom) },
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
