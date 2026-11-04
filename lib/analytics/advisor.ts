/**
 * Growth Advisor: explains how an account's performance changed between two equal periods and
 * suggests what to try next. Everything is computed from the workspace's own post metrics; no
 * benchmark, trend or prediction is invented. Findings are observations, not proof of cause.
 */
import { aggregateEngagementRate, groupBy, type GroupStat, type PostMetrics } from "@/lib/analytics/metrics";
import type { Recommendation as BestTimeRec } from "@/lib/analytics/best-time";

export type AdvisorPost = PostMetrics & { format: string; pillar: string | null };
export type Confidence = "high" | "medium" | "low";
export type AdvisorInsight = {
  kind: "format" | "pillar" | "weak_format" | "frequency" | "time";
  title: string;
  evidence: string;
  nextStep: string;
  confidence: Confidence;
  href: string;
};
export type AdvisorResult = {
  status: "ok" | "insufficient";
  /** Direction of engagement rate vs the previous period. */
  trend: "up" | "down" | "flat" | "unknown";
  headline: string;
  /** One-sentence "try this" summary combining the strongest suggestions. */
  suggestion: string | null;
  insights: AdvisorInsight[];
};

export const MIN_ADVISOR_POSTS = 5;
/** A group needs this many posts before we compare it with the average. */
const MIN_GROUP_POSTS = 3;
/** Relative difference (vs overall engagement rate) that counts as meaningful. */
const MEANINGFUL_LIFT = 0.1;

const pct = (v: number) => `${v.toFixed(1)}%`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function confidenceFor(samples: number): Confidence {
  return samples >= 10 ? "high" : samples >= 5 ? "medium" : "low";
}

function strongest(groups: GroupStat[], overall: number): GroupStat | null {
  return groups.find((g) => g.posts >= MIN_GROUP_POSTS && g.engagementRate !== null && g.engagementRate >= overall * (1 + MEANINGFUL_LIFT)) ?? null;
}

export function growthAdvice(input: {
  days: number;
  posts: AdvisorPost[];
  prevPosts: AdvisorPost[];
  bestTime: BestTimeRec | null;
  formatLabel: (format: string) => string;
}): AdvisorResult {
  const { days, posts, prevPosts, bestTime, formatLabel } = input;
  const er = aggregateEngagementRate(posts);

  if (posts.length < MIN_ADVISOR_POSTS || er === null) {
    return {
      status: "insufficient",
      trend: "unknown",
      headline: `Not enough posts in the last ${days} days to explain what's working (${plural(posts.length, "post")}; the advisor needs at least ${MIN_ADVISOR_POSTS}).`,
      suggestion: "Post regularly for a few weeks, ideally 3 or more times a week, and the advisor will compare what works.",
      insights: [],
    };
  }

  // Headline: engagement rate now vs the previous period.
  const erPrev = aggregateEngagementRate(prevPosts);
  let trend: AdvisorResult["trend"] = "unknown";
  let headline: string;
  if (erPrev === null || erPrev === 0 || prevPosts.length < MIN_GROUP_POSTS) {
    headline = `Your engagement rate is ${pct(er)} across ${plural(posts.length, "post")} in the last ${days} days. There isn't enough data from the ${days} days before to compare.`;
  } else {
    const rel = ((er - erPrev) / erPrev) * 100;
    trend = Math.abs(rel) < 5 ? "flat" : rel > 0 ? "up" : "down";
    headline =
      trend === "flat"
        ? `Your engagement rate held steady at ${pct(er)} over the last ${days} days (${pct(erPrev)} the ${days} days before).`
        : `Your engagement rate ${trend === "up" ? "rose" : "fell"} ${Math.abs(rel).toFixed(0)}% over the last ${days} days: ${pct(erPrev)} → ${pct(er)}.`;
  }

  const insights: AdvisorInsight[] = [];
  const byFormat = groupBy(posts, (p) => p.format);
  const prevByFormat = new Map(groupBy(prevPosts, (p) => p.format).map((g) => [g.key, g]));

  // Fewer posts is the most common, most fixable driver of a drop.
  if (prevPosts.length >= MIN_GROUP_POSTS && posts.length <= prevPosts.length * 0.75) {
    insights.push({
      kind: "frequency",
      title: "You posted less often",
      evidence: `${plural(posts.length, "post")} in the last ${days} days vs ${prevPosts.length} in the ${days} days before.`,
      nextStep: "Plan the week ahead in the calendar so busy weeks don't leave gaps.",
      confidence: confidenceFor(prevPosts.length),
      href: "/app/strategy",
    });
  }

  const topFormat = strongest(byFormat, er);
  if (topFormat) {
    const prevCount = prevByFormat.get(topFormat.key)?.posts ?? 0;
    const share = topFormat.posts / posts.length;
    const label = formatLabel(topFormat.key);
    insights.push({
      kind: "format",
      title: `${label}s get your best engagement`,
      evidence:
        `${label}s averaged ${pct(topFormat.engagementRate!)} vs ${pct(er)} overall, but were ${topFormat.posts} of ${posts.length} posts` +
        (prevCount > topFormat.posts ? ` (down from ${prevCount} the period before).` : "."),
      nextStep: share < 0.5 ? `Make at least 2 of your next 5 posts ${label.toLowerCase()}s.` : `Keep ${label.toLowerCase()}s as your main format.`,
      confidence: confidenceFor(topFormat.posts),
      href: "/app/studio",
    });
  }

  const byPillar = groupBy(posts, (p) => p.pillar);
  const topPillar = strongest(byPillar, er);
  if (topPillar) {
    insights.push({
      kind: "pillar",
      title: `“${topPillar.key}” content resonates`,
      evidence: `${topPillar.key} posts averaged ${pct(topPillar.engagementRate!)} vs ${pct(er)} overall (${plural(topPillar.posts, "post")}).`,
      nextStep: `Make “${topPillar.key}” a weekly fixture in your plan.`,
      confidence: confidenceFor(topPillar.posts),
      href: "/app/strategy",
    });
  }

  // A format that takes a big share of effort but underperforms.
  const weak = [...byFormat]
    .reverse()
    .find((g) => g.key !== topFormat?.key && g.posts >= 5 && g.posts / posts.length >= 0.3 && g.engagementRate !== null && g.engagementRate <= er * 0.8);
  if (weak) {
    const label = formatLabel(weak.key);
    insights.push({
      kind: "weak_format",
      title: `${label}s are underperforming`,
      evidence: `${label}s were ${Math.round((weak.posts / posts.length) * 100)}% of your posts but averaged ${pct(weak.engagementRate!)} vs ${pct(er)} overall.`,
      nextStep: topFormat ? `Turn some planned ${label.toLowerCase()}s into ${formatLabel(topFormat.key).toLowerCase()}s and compare.` : `Try a stronger hook or a different format for some of these.`,
      confidence: confidenceFor(weak.posts),
      href: "/app/analytics",
    });
  }

  if (bestTime) {
    insights.push({
      kind: "time",
      title: `Test posting on ${bestTime.label}`,
      evidence: `Posts in this window got ${bestTime.index.toFixed(2)}× your typical engagement (${plural(bestTime.samples, "post")}).`,
      nextStep: `Schedule your next two important posts on ${bestTime.label} and compare.`,
      confidence: bestTime.confidence,
      href: "/app/best-time",
    });
  }

  // "Try publishing more reels about Customer proof and test posting Thu 9 am–12 pm."
  const parts: string[] = [];
  if (topFormat || topPillar) {
    const what = topFormat ? `${formatLabel(topFormat.key).toLowerCase()}s` : "posts";
    parts.push(`publishing more ${what}${topPillar ? ` about “${topPillar.key}”` : ""}`);
  } else if (insights.some((i) => i.kind === "frequency")) {
    parts.push("getting back to your earlier posting rhythm");
  }
  if (bestTime) parts.push(`test posting on ${bestTime.label}`);
  const suggestion = parts.length ? `Try ${parts.join(" and ")}.` : null;

  return { status: "ok", trend, headline, suggestion, insights };
}
