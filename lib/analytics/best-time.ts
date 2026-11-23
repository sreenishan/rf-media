import { engagementRate, median, type PostMetrics } from "@/lib/analytics/metrics";
import { postZone } from "@/lib/time";

/**
 * Best-time-to-post estimation (pure, transparent heuristic — see PRD §5.9).
 *
 * 1. Convert each post's timestamp to its own zone: its account's, or the workspace's when the account
 *    follows it (postZone). A window such as "Tue 6–9 pm" is then each account's local time, also when
 *    posts from accounts in different zones are pooled, and it keeps its local hour across clock changes.
 * 2. Group into weekday × time window (3-hour windows).
 * 3. Score each window by the median of a per-post "performance index": the post's metric divided by
 *    the account's overall median for that metric (so windows are compared relative to the account's norm,
 *    which dampens outliers and differences in follower count over time).
 * 4. Apply recency weighting (posts in the last 30 days count double).
 * 5. Require a minimum sample per window; windows below it are shown but never recommended.
 * 6. Confidence depends on sample size and how far the window stands out.
 */
export const WINDOWS = [
  { start: 6, end: 9, label: "6–9 am" },
  { start: 9, end: 12, label: "9 am–12 pm" },
  { start: 12, end: 15, label: "12–3 pm" },
  { start: 15, end: 18, label: "3–6 pm" },
  { start: 18, end: 21, label: "6–9 pm" },
  { start: 21, end: 24, label: "9 pm–12 am" },
  { start: 0, end: 6, label: "12–6 am" },
] as const;
export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export type Metric = "reach" | "engagementRate" | "engagements";
/** A published post. `socialAccount.timezone` is its account's own zone; null or missing: the account follows the workspace's. */
export type BestTimePost = PostMetrics & { publishedAt: Date; format?: string; socialAccount?: { timezone?: string | null } | null };

export type Cell = { day: number; window: number; samples: number; index: number | null };
export type Recommendation = {
  day: number;
  window: number;
  label: string;
  index: number;
  samples: number;
  confidence: "high" | "medium" | "low";
  liftPercent: number;
};
export type BestTimeResult = {
  status: "ok" | "insufficient";
  metric: Metric;
  totalPosts: number;
  minSamples: number;
  cells: Cell[];
  recommendations: Recommendation[];
  /** Weekday-only and window-only views help when per-cell samples are thin. */
  byDay: { day: number; samples: number; index: number | null }[];
  byWindow: { window: number; samples: number; index: number | null }[];
  explanation: string;
};

export const MIN_TOTAL_POSTS = 12;
export const MIN_SAMPLES_PER_CELL = 3;

/** Weekday (0-6) and hour in an IANA timezone. */
export function localDayHour(date: Date, timeZone: string): { day: number; hour: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", hour: "numeric", hourCycle: "h23" }).formatToParts(date);
  const wd = parts.find((p) => p.type === "weekday")?.value ?? "Sun";
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  return { day: WEEKDAYS.indexOf(wd as (typeof WEEKDAYS)[number]), hour: hour === 24 ? 0 : hour };
}

export function windowOf(hour: number): number {
  return WINDOWS.findIndex((w) => hour >= w.start && hour < w.end);
}

function metricValue(p: BestTimePost, metric: Metric): number | null {
  if (metric === "reach") return p.reach ?? null;
  if (metric === "engagementRate") return engagementRate(p);
  const e = (p.likes ?? 0) + (p.comments ?? 0) + (p.shares ?? 0) + (p.saves ?? 0);
  return p.likes === null && p.comments === null ? null : e;
}

/** Whether Intl can read the zone. An account zone saved before zones were checked (free text) may not be. */
function readableZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

function weightedMedian(values: { v: number; w: number }[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a.v - b.v);
  const total = s.reduce((acc, x) => acc + x.w, 0);
  let acc = 0;
  for (const x of s) {
    acc += x.w;
    if (acc >= total / 2) return x.v;
  }
  return s[s.length - 1]!.v;
}

/**
 * Best posting windows from published posts. Each post is read in its own zone (step 1 above);
 * `timeZone` is the workspace's, for posts whose account follows it.
 */
export function computeBestTimes(
  posts: BestTimePost[],
  opts: { timeZone: string; metric?: Metric; now?: Date; minSamples?: number },
): BestTimeResult {
  const metric = opts.metric ?? "engagementRate";
  const minSamples = opts.minSamples ?? MIN_SAMPLES_PER_CELL;
  const now = opts.now ?? new Date();
  const valued = posts
    .map((p) => ({ p, v: metricValue(p, metric) }))
    .filter((x): x is { p: BestTimePost; v: number } => x.v !== null && Number.isFinite(x.v));

  const base = median(valued.map((x) => x.v));
  const empty = (explanation: string): BestTimeResult => ({
    status: "insufficient",
    metric,
    totalPosts: valued.length,
    minSamples,
    cells: [],
    recommendations: [],
    byDay: [],
    byWindow: [],
    explanation,
  });
  if (valued.length < MIN_TOTAL_POSTS || !base) {
    return empty(`Not enough data yet: ${valued.length} posts with ${metric === "reach" ? "reach" : "engagement"} data. We need at least ${MIN_TOTAL_POSTS} to estimate posting windows.`);
  }

  // A London account's 6:30 pm posts count as 6:30 pm in an India workspace too. An account zone Intl
  // can't read falls back to the workspace's, so one account can't break the dashboard or the digest.
  const zones = new Map<string, string>();
  const zoneOf = (p: BestTimePost) => {
    const zone = postZone(p.socialAccount, opts.timeZone);
    if (!zones.has(zone)) zones.set(zone, readableZone(zone) ? zone : opts.timeZone);
    return zones.get(zone)!;
  };

  type Sample = { v: number; w: number };
  const cellSamples = new Map<string, Sample[]>();
  const daySamples = new Map<number, Sample[]>();
  const winSamples = new Map<number, Sample[]>();
  for (const { p, v } of valued) {
    const { day, hour } = localDayHour(p.publishedAt, zoneOf(p));
    const window = windowOf(hour);
    const ageDays = (now.getTime() - p.publishedAt.getTime()) / 86400_000;
    const sample = { v: v / base, w: ageDays <= 30 ? 2 : 1 };
    const key = `${day}:${window}`;
    cellSamples.set(key, [...(cellSamples.get(key) ?? []), sample]);
    daySamples.set(day, [...(daySamples.get(day) ?? []), sample]);
    winSamples.set(window, [...(winSamples.get(window) ?? []), sample]);
  }

  const cells: Cell[] = [];
  for (let day = 0; day < 7; day++) {
    for (let window = 0; window < WINDOWS.length; window++) {
      const s = cellSamples.get(`${day}:${window}`) ?? [];
      cells.push({ day, window, samples: s.length, index: s.length ? weightedMedian(s) : null });
    }
  }

  const recommendations = cells
    .filter((c) => c.samples >= minSamples && c.index !== null && c.index > 1)
    .sort((a, b) => b.index! - a.index! || b.samples - a.samples)
    .slice(0, 3)
    .map((c) => {
      const lift = (c.index! - 1) * 100;
      const confidence: Recommendation["confidence"] = c.samples >= 8 && lift >= 20 ? "high" : c.samples >= 5 && lift >= 10 ? "medium" : "low";
      return { day: c.day, window: c.window, label: `${WEEKDAYS[c.day]} ${WINDOWS[c.window]!.label}`, index: c.index!, samples: c.samples, confidence, liftPercent: lift };
    });

  const summarize = (m: Map<number, Sample[]>, n: number) =>
    Array.from({ length: n }, (_, i) => {
      const s = m.get(i) ?? [];
      return { samples: s.length, index: s.length ? weightedMedian(s) : null };
    });

  const metricLabel = metric === "reach" ? "reach" : metric === "engagementRate" ? "engagement rate" : "engagements";
  return {
    status: recommendations.length ? "ok" : "insufficient",
    metric,
    totalPosts: valued.length,
    minSamples,
    cells,
    recommendations,
    byDay: summarize(daySamples, 7).map((d, day) => ({ day, ...d })),
    byWindow: summarize(winSamples, WINDOWS.length).map((w, window) => ({ window, ...w })),
    explanation: recommendations.length
      ? `Based on ${valued.length} posts. Each window is scored by the median ${metricLabel} of posts published in it, relative to your account's overall median (1.0×). Posts from the last 30 days count double. Windows need at least ${minSamples} posts to be recommended.`
      : `We analysed ${valued.length} posts, but no time window has at least ${minSamples} posts that perform above your typical ${metricLabel}. Try posting at a few different times so we can compare.`,
  };
}
