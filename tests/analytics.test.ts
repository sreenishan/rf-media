import { describe, expect, it } from "vitest";
import { aggregateEngagementRate, engagementRate, engagements, groupBy, outliers, percentChange } from "@/lib/analytics/metrics";
import { computeBestTimes, localDayHour, windowOf, MIN_TOTAL_POSTS } from "@/lib/analytics/best-time";
import { runAudit } from "@/lib/analytics/audit";

const post = (over: Partial<Parameters<typeof engagementRate>[0]> & { publishedAt?: Date; format?: string } = {}) => ({
  reach: 1000,
  impressions: 1400,
  likes: 40,
  comments: 5,
  shares: 3,
  saves: 2,
  publishedAt: new Date("2026-10-01T12:00:00Z"),
  format: "post",
  ...over,
});

describe("metric formulas", () => {
  it("engagements sum the reported interaction fields, treating missing as 0", () => {
    expect(engagements(post())).toBe(50);
    expect(engagements(post({ saves: null, shares: null }))).toBe(45);
  });

  it("engagement rate is engagements ÷ reach × 100 and null without reach", () => {
    expect(engagementRate(post())).toBeCloseTo(5);
    expect(engagementRate(post({ reach: null }))).toBeNull();
    expect(engagementRate(post({ reach: 0 }))).toBeNull();
  });

  it("aggregate rate is Σengagements ÷ Σreach (reach-weighted), excluding posts without reach", () => {
    const rate = aggregateEngagementRate([post({ reach: 1000 }), post({ reach: 3000, likes: 290 }), post({ reach: null })]);
    // (50 + 300) / 4000
    expect(rate).toBeCloseTo(8.75);
    expect(aggregateEngagementRate([post({ reach: null })])).toBeNull();
  });

  it("percent change handles zero/missing baselines without inventing numbers", () => {
    expect(percentChange(120, 100)).toBeCloseTo(20);
    expect(percentChange(5, 0)).toBeNull();
    expect(percentChange(null, 3)).toBeNull();
  });

  it("groups and ranks by engagement rate; flags outliers vs median", () => {
    const posts = [post({ format: "reel", likes: 140 }), post({ format: "reel", likes: 120 }), post({ format: "post" })];
    const g = groupBy(posts, (p) => p.format);
    expect(g[0]!.key).toBe("reel");
    expect(g[0]!.posts).toBe(2);
    const o = outliers([post(), post(), post({ reach: 5000 }), post({ reach: 100 })]);
    expect(o.high).toHaveLength(1);
    expect(o.low).toHaveLength(1);
  });
});

describe("best time to post", () => {
  it("converts to the account timezone", () => {
    // 2026-10-05 is a Monday. 13:00 UTC = 18:30 IST.
    expect(localDayHour(new Date("2026-10-05T13:00:00Z"), "Asia/Kolkata")).toEqual({ day: 1, hour: 18 });
    expect(windowOf(18)).toBe(4);
    expect(windowOf(2)).toBe(6);
  });

  it("returns 'insufficient' below the minimum sample", () => {
    const posts = Array.from({ length: MIN_TOTAL_POSTS - 1 }, () => post());
    const r = computeBestTimes(posts, { timeZone: "UTC" });
    expect(r.status).toBe("insufficient");
    expect(r.recommendations).toHaveLength(0);
    expect(r.explanation).toMatch(/Not enough data/);
  });

  it("recommends the window that outperforms, with sample counts, and never a thin window", () => {
    const now = new Date("2026-11-01T00:00:00Z");
    const posts = [];
    // Tuesdays 18:xx UTC: strong (5 posts). Other times: baseline.
    for (let i = 0; i < 5; i++) posts.push(post({ publishedAt: new Date(Date.UTC(2026, 9, 6 + i * 7, 18, 15)), likes: 120 }));
    for (let i = 0; i < 12; i++) posts.push(post({ publishedAt: new Date(Date.UTC(2026, 9, 1 + i, 10, 0)), likes: 40 }));
    // A single outstanding Sunday-night post should not be recommended (below min samples).
    posts.push(post({ publishedAt: new Date(Date.UTC(2026, 9, 11, 22, 0)), likes: 900 }));
    const r = computeBestTimes(posts, { timeZone: "UTC", now });
    expect(r.status).toBe("ok");
    const top = r.recommendations[0]!;
    expect(top.day).toBe(2);
    expect(top.window).toBe(4);
    expect(top.samples).toBe(5);
    expect(top.index).toBeGreaterThan(1);
    expect(r.recommendations.every((x) => x.samples >= r.minSamples)).toBe(true);
  });
});

describe("account audit", () => {
  it("excludes components without data from the score and lists coverage", () => {
    const now = new Date("2026-11-01T00:00:00Z");
    const result = runAudit({
      platform: "instagram",
      posts: [],
      days: [],
      brand: { website: "", ctaPreferences: [], offers: "", audienceDescription: "" },
      bestTime: null,
      now,
    });
    expect(result.components.find((c) => c.key === "growth")!.score).toBeNull();
    expect(result.coverage.some((c) => c.item === "Audience demographics" && !c.available)).toBe(true);
    expect(result.findings.some((f) => f.key === "consistency_low")).toBe(true);
    expect(result.summary).toMatch(/No posts found/);
  });

  it("produces evidence-backed findings with priority and confidence", () => {
    const now = new Date("2026-11-01T00:00:00Z");
    const posts = Array.from({ length: 30 }, (_, i) => ({
      ...post({ publishedAt: new Date(now.getTime() - (i * 3 + 1) * 86400_000), format: i % 3 === 0 ? "reel" : "post", likes: i % 3 === 0 ? 150 : 40 }),
      caption: `Post ${i}`,
      pillarName: i % 2 ? "Education" : null,
    }));
    const r = runAudit({ platform: "instagram", posts, days: [], brand: { website: "https://x.test", ctaPreferences: ["Book now"], offers: "", audienceDescription: "a" }, bestTime: null, now });
    expect(r.overallScore).not.toBeNull();
    const format = r.findings.find((f) => f.key === "format_reel");
    expect(format).toBeDefined();
    expect(format!.evidence.length).toBeGreaterThan(0);
    expect(["high", "medium", "low"]).toContain(format!.confidence);
  });
});
