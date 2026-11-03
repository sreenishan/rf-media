/**
 * Metric definitions (pure functions). Formulas are shown to users in the UI.
 *
 * - Engagements = likes + comments + shares + saves (fields the platform reports; missing fields count as 0)
 * - Engagement rate (by reach) = engagements ÷ reach × 100, computed per post then averaged weighted by reach
 *   (equivalently Σengagements ÷ Σreach). Posts without reach are excluded.
 * - Follower change = followers at end of period − followers at start of period
 */
export const FORMULAS = {
  engagements: "Likes + comments + shares + saves",
  engagementRate: "Total engagements ÷ total reach × 100 (posts without reach are excluded)",
  followerChange: "Followers on the last day of the period − followers on the first day",
  reach: "Unique accounts reached, as reported by the platform",
  clickThrough: "Link clicks ÷ reach × 100",
};

export type PostMetrics = {
  reach: number | null;
  impressions: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  videoViews?: number | null;
  linkClicks?: number | null;
};

export function engagements(p: PostMetrics): number {
  return (p.likes ?? 0) + (p.comments ?? 0) + (p.shares ?? 0) + (p.saves ?? 0);
}

export function engagementRate(p: PostMetrics): number | null {
  if (!p.reach) return null;
  return (engagements(p) / p.reach) * 100;
}

/** Aggregate engagement rate: Σengagements ÷ Σreach over posts with reach. */
export function aggregateEngagementRate(posts: PostMetrics[]): number | null {
  const withReach = posts.filter((p) => (p.reach ?? 0) > 0);
  const reach = withReach.reduce((s, p) => s + (p.reach ?? 0), 0);
  if (!reach) return null;
  return (withReach.reduce((s, p) => s + engagements(p), 0) / reach) * 100;
}

export function percentChange(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

export function sum<T>(items: T[], pick: (t: T) => number | null | undefined): number {
  return items.reduce((s, t) => s + (pick(t) ?? 0), 0);
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export type GroupStat = { key: string; posts: number; reach: number; engagementRate: number | null; avgReach: number };

/** Compare groups (format, pillar…) on reach and engagement rate. */
export function groupBy<T extends PostMetrics>(posts: T[], keyOf: (p: T) => string | null): GroupStat[] {
  const groups = new Map<string, T[]>();
  for (const p of posts) {
    const k = keyOf(p);
    if (!k) continue;
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  return [...groups.entries()]
    .map(([key, items]) => ({
      key,
      posts: items.length,
      reach: sum(items, (i) => i.reach),
      avgReach: sum(items, (i) => i.reach) / items.length,
      engagementRate: aggregateEngagementRate(items),
    }))
    .sort((a, b) => (b.engagementRate ?? -1) - (a.engagementRate ?? -1));
}

/** Detect outliers (posts performing > 2× or < 0.4× the median reach). */
export function outliers<T extends PostMetrics>(posts: T[]) {
  const med = median(posts.map((p) => p.reach ?? 0).filter((r) => r > 0));
  if (!med) return { high: [] as T[], low: [] as T[], median: null };
  return {
    high: posts.filter((p) => (p.reach ?? 0) > med * 2),
    low: posts.filter((p) => (p.reach ?? 0) > 0 && (p.reach ?? 0) < med * 0.4),
    median: med,
  };
}
