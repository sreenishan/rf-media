import { aggregateEngagementRate, groupBy, outliers, percentChange, sum, type PostMetrics } from "@/lib/analytics/metrics";
import type { BestTimeResult } from "@/lib/analytics/best-time";
import { FORMAT_LABELS, type Format } from "@/lib/platforms";

/**
 * Account audit (pure). Produces score components with methodology, findings with evidence,
 * and an explicit data-coverage list. Components without data are excluded from the overall score.
 */
export type AuditPost = PostMetrics & { publishedAt: Date; format: string; pillarName: string | null; caption: string };
export type AuditDay = { date: Date; followers: number | null; linkClicks: number | null; profileVisits: number | null };

export type ScoreComponent = { key: string; label: string; score: number | null; weight: number; method: string; detail: string };
export type Finding = {
  kind: "strength" | "opportunity";
  key: string;
  title: string;
  evidence: string[];
  action: string;
  priority: "high" | "medium" | "low";
  effort: "low" | "medium" | "high";
  confidence: "high" | "medium" | "low";
  category: string;
  expectedImpact: string;
};
export type Coverage = { item: string; available: boolean; note: string };
export type AuditResult = { overallScore: number | null; components: ScoreComponent[]; findings: Finding[]; coverage: Coverage[]; summary: string; periodDays: number; postCount: number };

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
const pct = (n: number | null) => (n === null ? "n/a" : `${n.toFixed(1)}%`);

export function runAudit(input: {
  platform: string;
  posts: AuditPost[];
  days: AuditDay[];
  brand: { website: string; ctaPreferences: string[]; offers: string; audienceDescription: string };
  bestTime: BestTimeResult | null;
  now?: Date;
  periodDays?: number;
}): AuditResult {
  const now = input.now ?? new Date();
  const periodDays = input.periodDays ?? 90;
  const since = new Date(now.getTime() - periodDays * 86400_000);
  const posts = input.posts.filter((p) => p.publishedAt >= since).sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime());
  const days = input.days.filter((d) => d.date >= since).sort((a, b) => a.date.getTime() - b.date.getTime());
  const components: ScoreComponent[] = [];
  const findings: Finding[] = [];
  const coverage: Coverage[] = [];

  // 1. Consistency
  const weeks = periodDays / 7;
  const perWeek = posts.length / weeks;
  let longestGap = 0;
  for (let i = 1; i < posts.length; i++) longestGap = Math.max(longestGap, (posts[i]!.publishedAt.getTime() - posts[i - 1]!.publishedAt.getTime()) / 86400_000);
  components.push({
    key: "consistency",
    label: "Posting consistency",
    score: posts.length ? clamp((Math.min(perWeek, 4) / 4) * 80 + (longestGap <= 7 ? 20 : longestGap <= 14 ? 10 : 0)) : 0,
    weight: 0.25,
    method: "Up to 80 points for posts per week (4+/week = full), plus 20 if no gap longer than 7 days (10 if ≤14).",
    detail: `${perWeek.toFixed(1)} posts/week; longest gap ${Math.round(longestGap)} days.`,
  });
  if (perWeek < 2) {
    findings.push({
      kind: "opportunity",
      key: "consistency_low",
      category: "consistency",
      title: "Post more consistently",
      evidence: [`${posts.length} posts in the last ${periodDays} days (${perWeek.toFixed(1)} per week).`, `Longest gap between posts: ${Math.round(longestGap)} days.`],
      action: "Plan a realistic cadence (e.g. 3 posts per week) in the calendar and batch-create a week at a time in the AI studio.",
      priority: "high",
      effort: "medium",
      confidence: "high",
      expectedImpact: "More consistent posting usually gives the algorithm and your audience more chances to engage; results vary.",
    });
  } else if (longestGap <= 10) {
    findings.push({
      kind: "strength",
      key: "consistency_good",
      category: "consistency",
      title: "Consistent posting rhythm",
      evidence: [`${perWeek.toFixed(1)} posts per week with no gap longer than ${Math.round(longestGap)} days.`],
      action: "Keep this cadence; use the calendar to protect it during busy weeks.",
      priority: "low",
      effort: "low",
      confidence: "high",
      expectedImpact: "Maintains current momentum.",
    });
  }

  // 2. Engagement trend (own baseline, no external benchmarks)
  const recentCut = new Date(now.getTime() - 30 * 86400_000);
  const recent = posts.filter((p) => p.publishedAt >= recentCut);
  const earlier = posts.filter((p) => p.publishedAt < recentCut);
  const erAll = aggregateEngagementRate(posts);
  const erRecent = aggregateEngagementRate(recent);
  const erEarlier = aggregateEngagementRate(earlier);
  const erChange = percentChange(erRecent, erEarlier);
  coverage.push({ item: "Reach & engagement per post", available: erAll !== null, note: erAll !== null ? `${posts.length} posts` : "Not reported for this account yet." });
  components.push({
    key: "engagement",
    label: "Engagement trend",
    score: erAll === null ? null : clamp(60 + (erChange ?? 0) * 1.5),
    weight: 0.25,
    method: "Starts at 60; moves 1.5 points per 1% change in engagement rate (last 30 days vs the 60 days before). Compared to your own history, not other accounts.",
    detail: `Engagement rate ${pct(erRecent)} (last 30 days) vs ${pct(erEarlier)} before.`,
  });

  if (erChange !== null && erChange <= -10 && recent.length >= 4 && earlier.length >= 4) {
    findings.push({
      kind: "opportunity",
      key: "engagement_declining",
      category: "content",
      title: "Engagement rate is declining",
      evidence: [
        `Engagement rate fell from ${pct(erEarlier)} to ${pct(erRecent)} (${erChange.toFixed(0)}%) comparing the last 30 days with the 60 days before.`,
        `Based on ${recent.length} recent and ${earlier.length} earlier posts.`,
      ],
      action: "Revisit your strongest older posts: reuse their hooks and formats, and test one new hook style this week.",
      priority: erChange <= -25 ? "high" : "medium",
      effort: "medium",
      confidence: recent.length >= 8 ? "medium" : "low",
      expectedImpact: "Aims to recover engagement towards your earlier level; results vary.",
    });
  }

  // 3. Format mix
  const byFormat = groupBy(posts, (p) => p.format);
  const formatScore = byFormat.length === 0 ? null : clamp(Math.min(byFormat.length, 3) * 25 + 25);
  components.push({ key: "format_mix", label: "Format mix", score: formatScore, weight: 0.15, method: "25 points per distinct format used (up to 3), plus 25 base.", detail: byFormat.map((f) => `${FORMAT_LABELS[f.key as Format] ?? f.key}: ${f.posts}`).join(", ") || "No posts" });
  if (byFormat.length >= 2) {
    const best = byFormat[0]!;
    const share = best.posts / posts.length;
    const avgEr = erAll ?? 0;
    if (best.engagementRate !== null && best.posts >= 4 && best.engagementRate > avgEr * 1.2 && share < 0.4) {
      findings.push({
        kind: "opportunity",
        key: `format_${best.key}`,
        category: "format",
        title: `Test more ${FORMAT_LABELS[best.key as Format] ?? best.key} posts`,
        evidence: [
          `${FORMAT_LABELS[best.key as Format] ?? best.key} posts: ${pct(best.engagementRate)} engagement rate across ${best.posts} posts, vs ${pct(avgEr)} overall.`,
          `They are only ${Math.round(share * 100)}% of what you publish.`,
        ],
        action: `Plan 2 extra ${FORMAT_LABELS[best.key as Format]?.toLowerCase() ?? best.key} posts over the next two weeks and compare results.`,
        priority: "high",
        effort: "medium",
        confidence: best.posts >= 8 ? "high" : "medium",
        expectedImpact: "Likely to raise average engagement if the pattern holds — treat it as a test.",
      });
    }
  }

  // 4. Pillars
  const tagged = posts.filter((p) => p.pillarName);
  const byPillar = groupBy(tagged, (p) => p.pillarName);
  coverage.push({ item: "Content pillar tagging", available: tagged.length > 0, note: tagged.length ? `${tagged.length} of ${posts.length} posts tagged` : "Tag posts with pillars to compare topics." });
  components.push({
    key: "pillars",
    label: "Content pillar balance",
    score: posts.length ? clamp((tagged.length / posts.length) * 50 + Math.min(byPillar.length, 4) * 12.5) : null,
    weight: 0.15,
    method: "Up to 50 points for the share of posts tagged with a pillar, plus 12.5 per active pillar (up to 4).",
    detail: `${byPillar.length} pillars used; ${tagged.length}/${posts.length} posts tagged.`,
  });
  const strongPillar = byPillar.find((p) => p.posts >= 4 && (p.engagementRate ?? 0) > (erAll ?? 0) * 1.15);
  if (strongPillar) {
    findings.push({
      kind: "strength",
      key: `pillar_${strongPillar.key}`,
      category: "pillar",
      title: `“${strongPillar.key}” content resonates`,
      evidence: [`${pct(strongPillar.engagementRate)} engagement rate across ${strongPillar.posts} posts vs ${pct(erAll)} overall.`],
      action: `Make “${strongPillar.key}” a weekly fixture in your plan.`,
      priority: "medium",
      effort: "low",
      confidence: strongPillar.posts >= 8 ? "high" : "medium",
      expectedImpact: "Builds on a proven topic.",
    });
  }
  const weakPillar = [...byPillar].reverse().find((p) => p.posts >= 4 && (p.engagementRate ?? 0) < (erAll ?? 0) * 0.75);
  if (weakPillar) {
    findings.push({
      kind: "opportunity",
      key: `pillar_weak_${weakPillar.key}`,
      category: "pillar",
      title: `Rework the “${weakPillar.key}” angle`,
      evidence: [`${pct(weakPillar.engagementRate)} engagement rate across ${weakPillar.posts} posts vs ${pct(erAll)} overall.`],
      action: "Try a stronger hook or a different format for this pillar before cutting it — it may still serve conversions.",
      priority: "medium",
      effort: "medium",
      confidence: "medium",
      expectedImpact: "May lift engagement on this topic.",
    });
  }

  // 5. Audience growth
  const withFollowers = days.filter((d) => d.followers !== null);
  coverage.push({ item: "Follower history", available: withFollowers.length > 1, note: withFollowers.length > 1 ? `${withFollowers.length} daily data points` : "Not available for this account." });
  if (withFollowers.length > 1) {
    const first = withFollowers[0]!.followers!;
    const last = withFollowers[withFollowers.length - 1]!.followers!;
    const growth = percentChange(last, first) ?? 0;
    components.push({ key: "growth", label: "Audience growth", score: clamp(50 + growth * 10), weight: 0.1, method: "Starts at 50; ±10 points per 1% follower change over the period.", detail: `${first.toLocaleString("en-IN")} → ${last.toLocaleString("en-IN")} followers (${growth >= 0 ? "+" : ""}${growth.toFixed(1)}%).` });
  } else {
    components.push({ key: "growth", label: "Audience growth", score: null, weight: 0.1, method: "Requires follower history.", detail: "Not available." });
  }

  // 6. Conversion path
  const clicks = sum(days, (d) => d.linkClicks) || sum(posts, (p) => p.linkClicks ?? 0);
  const hasCta = input.brand.ctaPreferences.length > 0;
  const hasSite = !!input.brand.website;
  coverage.push({ item: "Link clicks", available: clicks > 0, note: clicks > 0 ? `${clicks.toLocaleString("en-IN")} clicks` : "No click data — use tracked links." });
  coverage.push({ item: "Profile bio & link", available: false, note: "Not available via the API for most accounts — review manually using the checklist." });
  components.push({
    key: "conversion",
    label: "Conversion path",
    score: clamp((hasSite ? 35 : 0) + (hasCta ? 35 : 0) + (clicks > 0 ? 30 : 0)),
    weight: 0.1,
    method: "35 for a website in your brand profile, 35 for defined calls to action, 30 if link clicks are being recorded.",
    detail: [hasSite ? "Website set" : "No website", hasCta ? "CTAs defined" : "No CTAs", clicks > 0 ? "Clicks tracked" : "No click data"].join(" · "),
  });
  if (!hasCta || clicks === 0) {
    findings.push({
      kind: "opportunity",
      key: "conversion_path",
      category: "conversion",
      title: "Make the next step obvious",
      evidence: [!hasCta ? "No preferred call to action in your brand profile." : "Calls to action are defined.", clicks === 0 ? "No link clicks recorded in this period." : `${clicks} link clicks recorded.`],
      action: "Add a clear CTA to your brand profile and use a tracked link in your bio and lead-focused posts.",
      priority: "high",
      effort: "low",
      confidence: "medium",
      expectedImpact: "Makes it measurable whether posts lead to enquiries.",
    });
  }

  // Outliers
  const out = outliers(posts);
  if (out.high.length) {
    findings.push({
      kind: "strength",
      key: "outliers_high",
      category: "content",
      title: `${out.high.length} post${out.high.length > 1 ? "s" : ""} reached over twice your typical audience`,
      evidence: out.high.slice(0, 3).map((p) => `“${p.caption.slice(0, 60)}” — ${FORMAT_LABELS[p.format as Format] ?? p.format}, reach ${(p.reach ?? 0).toLocaleString("en-IN")} (median ${Math.round(out.median ?? 0).toLocaleString("en-IN")}).`),
      action: "Repurpose these topics into a new format, or follow up with a deeper post.",
      priority: "medium",
      effort: "low",
      confidence: "medium",
      expectedImpact: "Reuses angles your audience already responded to.",
    });
  }

  // Best time
  if (input.bestTime?.status === "ok") {
    const top = input.bestTime.recommendations[0]!;
    findings.push({
      kind: "opportunity",
      key: `best_time_${top.day}_${top.window}`,
      category: "timing",
      title: `Test posting on ${top.label}`,
      evidence: [`Posts in this window performed ${top.index.toFixed(2)}× your typical ${input.bestTime.metric === "reach" ? "reach" : "engagement rate"} (${top.samples} posts).`],
      action: `Schedule your next two important posts in the ${top.label} window and compare.`,
      priority: "medium",
      effort: "low",
      confidence: top.confidence,
      expectedImpact: "Small, low-effort improvement if the pattern holds.",
    });
  }
  coverage.push({ item: "Audience demographics", available: false, note: "Not imported. We don't estimate demographics." });

  const scored = components.filter((c) => c.score !== null);
  const weight = scored.reduce((s, c) => s + c.weight, 0);
  const overallScore = weight ? Math.round(scored.reduce((s, c) => s + c.score! * c.weight, 0) / weight) : null;
  const strengths = findings.filter((f) => f.kind === "strength").length;
  const opps = findings.filter((f) => f.kind === "opportunity").length;
  const summary = posts.length
    ? `Analysed ${posts.length} posts from the last ${periodDays} days. Found ${strengths} strength${strengths === 1 ? "" : "s"} and ${opps} opportunit${opps === 1 ? "y" : "ies"}. The score is a guide built from the components below — not a definitive rating.`
    : `No posts found in the last ${periodDays} days, so most of this audit is unavailable. Start publishing and re-run the audit in a few weeks.`;

  const order = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) => (a.kind === b.kind ? order[a.priority] - order[b.priority] : a.kind === "opportunity" ? -1 : 1));
  return { overallScore, components, findings, coverage, summary, periodDays, postCount: posts.length };
}
