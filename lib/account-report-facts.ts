import "server-only";
import { db } from "@/lib/db";
import { stringList } from "@/lib/json";
import { loadPosts } from "@/lib/analytics/queries";
import { runAudit } from "@/lib/analytics/audit";
import { computeBestTimes } from "@/lib/analytics/best-time";
import { hashtagPerformance, strongHashtags } from "@/lib/analytics/hashtags";
import { aggregateEngagementRate, engagementRate, groupBy, sum } from "@/lib/analytics/metrics";
import { FORMAT_LABELS, getPlatform, type Format } from "@/lib/platforms";
import { formatInZone } from "@/lib/time";
import type { FactBlock } from "@/lib/assistant";

const PERIOD_DAYS = 90;
const pct = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "not available" : `${v.toFixed(1)}%`);
const n = (v: number) => Math.round(v).toLocaleString("en-IN");
const fmtLabel = (f: string) => FORMAT_LABELS[f as Format] ?? f;

/** Platforms whose post analytics are imported today (others only show posts made through RF Media or demo data). */
const ANALYTICS_IMPORT = new Set(["linkedin"]);

/**
 * One account's measured data as numbered fact blocks for the AI report. Nothing is written to the
 * database (the rule-based audit is computed, not saved). Missing data is stated as missing.
 */
export async function gatherAccountFacts(workspaceId: string, socialAccountId: string, now = new Date()): Promise<FactBlock[]> {
  const account = await db.socialAccount.findFirstOrThrow({ where: { id: socialAccountId, workspaceId } });
  const tz = account.timezone;
  const since = new Date(now.getTime() - PERIOD_DAYS * 86400_000);
  const [brand, posts, days] = await Promise.all([
    db.brandProfile.findUnique({ where: { workspaceId } }),
    loadPosts(workspaceId, { accountIds: [account.id], from: since }),
    db.accountMetricDaily.findMany({ where: { socialAccountId: account.id, date: { gte: since } }, orderBy: { date: "asc" } }),
  ]);
  const platform = getPlatform(account.platform);
  const blocks: Omit<FactBlock, "id">[] = [];

  blocks.push({
    title: "Account",
    href: "/app/accounts",
    lines: [
      `${platform.name} account "${account.displayName}" (@${account.username}), status ${account.connectionStatus}.`,
      account.isDemo
        ? "This is a demo account: every number below is sample data, not real results."
        : ANALYTICS_IMPORT.has(account.platform)
          ? `Analytics are imported from ${platform.name}${account.lastSyncAt ? `; last synced ${formatInZone(account.lastSyncAt, tz, { day: "numeric", month: "short", year: "numeric" })}` : "; not synced yet"}.`
          : `Analytics import from ${platform.name} isn't available yet, so only posts published through RF Media have data.`,
      `Report period: the last ${PERIOD_DAYS} days, up to ${formatInZone(now, tz, { day: "numeric", month: "short", year: "numeric" })}.`,
    ],
  });

  blocks.push({
    title: "Brand profile",
    href: "/app/brand",
    lines: brand
      ? [
          `Business: ${brand.businessName || "(no name)"}${brand.category ? ` (${brand.category})` : ""}${brand.location ? `, ${brand.location}` : ""}.`,
          brand.audienceDescription ? `Audience: ${brand.audienceDescription}` : "Audience: not described yet.",
          `Tone: ${brand.tone}. Products/services: ${stringList(brand.productsServices).join(", ") || "not listed"}.`,
          brand.differentiators ? `Differentiators: ${brand.differentiators}` : "Differentiators: not described.",
          brand.offers ? `Current offers: ${brand.offers}` : "Current offers: none listed.",
        ]
      : ["No brand profile has been filled in yet."],
  });

  // Results and frequency
  const weeks = PERIOD_DAYS / 7;
  const sorted = [...posts].sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime());
  let longestGap = 0;
  for (let i = 1; i < sorted.length; i++) longestGap = Math.max(longestGap, (sorted[i]!.publishedAt.getTime() - sorted[i - 1]!.publishedAt.getTime()) / 86400_000);
  const followers = days.filter((d) => d.followers !== null);
  const followerChange = followers.length >= 2 ? followers.at(-1)!.followers! - followers[0]!.followers! : null;
  const reach = sum(posts, (p) => p.reach);
  blocks.push({
    title: `Results, last ${PERIOD_DAYS} days`,
    href: "/app/analytics?range=90",
    lines: posts.length
      ? [
          `Posts published: ${posts.length} (${(posts.length / weeks).toFixed(1)} per week). Longest gap between posts: ${Math.round(longestGap)} days.`,
          `Total reach: ${n(reach)}; average reach per post: ${n(reach / posts.length)}.`,
          `Engagement rate across posts: ${pct(aggregateEngagementRate(posts))}.`,
          followerChange === null ? "Follower change: not reported for this period." : `Follower change: ${followerChange >= 0 ? "+" : ""}${n(followerChange)} (from ${n(followers[0]!.followers!)} to ${n(followers.at(-1)!.followers!)}).`,
        ]
      : [`No posts with analytics in the last ${PERIOD_DAYS} days.`],
  });

  if (posts.length) {
    blocks.push({
      title: "Formats",
      href: "/app/analytics?range=90",
      lines: groupBy(posts, (p) => p.format).map((f) => `${fmtLabel(f.key)}: ${pct(f.engagementRate)} engagement, average reach ${n(f.avgReach)}, across ${f.posts} posts${f.posts < 5 ? " (small sample)" : ""}.`),
    });
    const pillars = groupBy(posts, (p) => p.pillar?.name ?? null);
    blocks.push({
      title: "Content pillars (topics)",
      href: "/app/strategy",
      lines: pillars.length
        ? pillars.map((p) => `"${p.key}": ${pct(p.engagementRate)} engagement across ${p.posts} posts${p.posts < 5 ? " (small sample)" : ""}.`)
        : ["Posts aren't tagged with content pillars, so topic performance can't be compared."],
    });
    const rated = posts.filter((p) => engagementRate(p) !== null);
    const byEr = [...rated].sort((a, b) => (engagementRate(b) ?? 0) - (engagementRate(a) ?? 0));
    const line = (p: (typeof posts)[number]) =>
      `"${p.caption.split("\n")[0]!.slice(0, 90)}" (${fmtLabel(p.format)}, ${formatInZone(p.publishedAt, tz, { day: "numeric", month: "short" })}): engagement ${pct(engagementRate(p))}, reach ${n(p.reach ?? 0)}.`;
    blocks.push({
      title: "Strongest and weakest posts by engagement rate",
      href: "/app/analytics?range=90",
      lines:
        rated.length >= 6
          ? [...byEr.slice(0, 3).map((p) => `Top: ${line(p)}`), ...byEr.slice(-3).reverse().map((p) => `Lowest: ${line(p)}`)]
          : [`Only ${rated.length} posts have engagement data, too few to compare individual posts.`],
    });
  }

  const best = computeBestTimes(posts, { timeZone: tz });
  blocks.push({
    title: "Best times to post",
    href: "/app/best-time",
    lines: best.status === "ok" ? best.recommendations.slice(0, 3).map((r, i) => `${i === 0 ? "Best" : `Alternative ${i}`}: ${r.label}, ${r.index.toFixed(2)}× this account's typical engagement from ${r.samples} posts (${r.confidence} confidence).`) : [best.explanation],
  });

  const tags = hashtagPerformance(posts);
  blocks.push({
    title: "Hashtags",
    href: "/app/analytics?range=90",
    lines:
      tags.status === "ok"
        ? [
            `${tags.postsWithTags} of ${tags.totalPosts} posts use hashtags; overall engagement ${pct(tags.overall)}.`,
            ...strongHashtags(tags).map((h) => `#${h.tag}: ${pct(h.engagementRate)} across ${h.uses} posts (above this account's average).`),
            ...tags.tags.slice(-2).map((h) => `#${h.tag}: ${pct(h.engagementRate)} across ${h.uses} posts (among the lowest).`),
          ]
        : [`Not enough hashtag data: ${tags.postsWithTags} of ${tags.totalPosts} posts use hashtags.`],
  });

  // The rule-based audit, computed fresh (not saved), supplies strengths, gaps and coverage.
  const audit = runAudit({
    platform: account.platform,
    posts: posts.map((p) => ({ ...p, pillarName: p.pillar?.name ?? null })),
    days,
    brand: { website: brand?.website ?? "", ctaPreferences: stringList(brand?.ctaPreferences), offers: brand?.offers ?? "", audienceDescription: brand?.audienceDescription ?? "" },
    bestTime: best,
    now,
    periodDays: PERIOD_DAYS,
  });
  blocks.push({
    title: "Latest audit findings (rule-based)",
    href: `/app/audit?account=${account.id}`,
    lines: [
      `Audit score ${audit.overallScore ?? "not available"} out of 100. ${audit.summary}`,
      ...audit.findings.map((f) => `${f.kind === "strength" ? "Strength" : "Opportunity"}: ${f.title}. Evidence: ${f.evidence.join(" ")}`),
    ],
  });
  blocks.push({
    title: "Data coverage",
    href: `/app/audit?account=${account.id}`,
    lines: audit.coverage.filter((c) => !c.available).map((c) => `Missing: ${c.item}. ${c.note}`).concat(audit.coverage.length && audit.coverage.every((c) => c.available) ? ["All the data the audit uses is available."] : []),
  });

  return blocks.map((b, i) => ({ ...b, id: `F${i + 1}` }));
}
