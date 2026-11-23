import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { aggregateEngagementRate, engagementRate, engagements, groupBy, outliers, percentChange } from "@/lib/analytics/metrics";
import { computeBestTimes, localDayHour, windowOf, MIN_TOTAL_POSTS } from "@/lib/analytics/best-time";
import { bestTimeFor } from "@/lib/analytics/queries";
import { runAudit } from "@/lib/analytics/audit";
import { addDaysKey, zonedWallTimeToUtc } from "@/lib/time";

const post = (over: Partial<Parameters<typeof engagementRate>[0]> & { publishedAt?: Date; format?: string; socialAccount?: { timezone: string | null } } = {}) => ({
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

  const at = zonedWallTimeToUtc;
  const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => addDaysKey(from, i));
  const samplesIn = (r: ReturnType<typeof computeBestTimes>, day: number, window: number) => r.cells.find((c) => c.day === day && c.window === window)!.samples;

  it("reads each post in its own account's zone: a London account in an India workspace, across 25 Oct 2026", () => {
    // The London account does best on Tuesdays at 6:30 pm London time, before and after its clocks go back.
    const strong = ["2026-10-13", "2026-10-20", "2026-10-27", "2026-11-03", "2026-11-10"].map((d) =>
      post({ publishedAt: at(`${d}T18:30`, "Europe/London"), likes: 120, socialAccount: { timezone: "Europe/London" } }),
    );
    // Ordinary posts at 10 am from an account that follows the workspace's zone.
    const ordinary = days("2026-10-01", 12).map((d) => post({ publishedAt: at(`${d}T10:00`, "Asia/Kolkata"), socialAccount: { timezone: null } }));
    const r = computeBestTimes([...strong, ...ordinary], { timeZone: "Asia/Kolkata", now: new Date("2026-11-20T00:00:00Z") });
    expect(r.recommendations.map((x) => [x.label, x.samples])).toEqual([["Tue 6–9 pm", 5]]);
    // In India time London's evenings were 11 pm on Tuesday (BST) and midnight on Wednesday (GMT).
    expect(samplesIn(r, 2, 5) + samplesIn(r, 3, 6)).toBe(0);
    expect(r.byWindow[1]!.samples).toBe(12);
  });

  it("the reverse: an India account in a London workspace, while the workspace's own posts keep their London hour", () => {
    // The India account does best on Thursdays at 6:30 pm India time (2 pm, then 1 pm in London).
    const strong = ["2026-10-08", "2026-10-15", "2026-10-22", "2026-10-29", "2026-11-05"].map((d) =>
      post({ publishedAt: at(`${d}T18:30`, "Asia/Kolkata"), likes: 120, socialAccount: { timezone: "Asia/Kolkata" } }),
    );
    // 9:30 am London time around both of London's clock changes (25 Oct 2026, 28 Mar 2027): 08:30Z in summer, 09:30Z in winter.
    const ordinary = [...days("2026-10-22", 6), ...days("2027-03-25", 6)].map((d) => post({ publishedAt: at(`${d}T09:30`, "Europe/London"), socialAccount: { timezone: null } }));
    const r = computeBestTimes([...strong, ...ordinary], { timeZone: "Europe/London", now: new Date("2027-04-15T00:00:00Z") });
    expect(r.recommendations.map((x) => [x.label, x.samples])).toEqual([["Thu 6–9 pm", 5]]);
    expect(samplesIn(r, 4, 2)).toBe(0);
    expect(r.byWindow.filter((w) => w.samples > 0).map((w) => [w.window, w.samples])).toEqual([
      [1, 12],
      [4, 5],
    ]);
  });

  it("keeps a New York account's local hour across its clock changes (1 Nov 2026, 14 Mar 2027)", () => {
    // 10:30 am New York time every day around each change: 14:30Z in summer, 15:30Z in winter.
    const posts = [...days("2026-10-26", 12), ...days("2027-03-08", 12)].map((d) => post({ publishedAt: at(`${d}T10:30`, "America/New_York"), socialAccount: { timezone: "America/New_York" } }));
    const r = computeBestTimes(posts, { timeZone: "UTC", now: new Date("2027-04-01T00:00:00Z") });
    expect(r.byWindow.filter((w) => w.samples > 0).map((w) => [w.window, w.samples])).toEqual([[1, 24]]);
    // Both Sundays are the change days themselves, still counted as Sunday 10:30 am.
    expect(samplesIn(r, 0, 1)).toBe(2);
  });

  it("reads a post in the workspace's zone when its account's zone can't be read", () => {
    const posts = days("2026-11-02", 12).map((d) => post({ publishedAt: at(`${d}T09:30`, "Europe/London"), socialAccount: { timezone: "Not/AZone" } }));
    const r = computeBestTimes(posts, { timeZone: "Europe/London" });
    expect(r.byWindow[1]!.samples).toBe(12);
  });
});

describe("best times from the database", () => {
  afterEach(() => vi.useRealTimers());

  /** A workspace in `timeZone` with one account per zone (null: follows the workspace's). */
  async function workspaceWith(timeZone: string, zones: (string | null)[]) {
    const user = await db.user.create({ data: { email: `besttime-${Date.now()}-${Math.random()}@analytics.test`, name: "Best Timer", passwordHash: "x" } });
    const ws = await db.workspace.create({ data: { name: "Best time WS", ownerUserId: user.id, timezone: timeZone } });
    const accounts = [];
    for (const [i, zone] of zones.entries()) {
      accounts.push(await db.socialAccount.create({ data: { workspaceId: ws.id, platform: "linkedin", platformAccountId: `bt-${i}-${Date.now()}-${Math.random()}`, username: `bt${i}`, displayName: `BT${i}`, isDemo: true, timezone: zone } }));
    }
    return { ws, accounts };
  }

  let n = 0;
  const posted = (workspaceId: string, accountId: string, wall: string, zone: string, likes: number) =>
    db.platformPost.create({ data: { workspaceId, socialAccountId: accountId, platformPostId: `bt-${n++}-${Math.random()}`, format: "post", publishedAt: zonedWallTimeToUtc(wall, zone), reach: 1000, likes, comments: 0 } });

  /** Tuesdays 6:30 pm in `zone` across 25 Oct 2026 do best; Monday mornings are ordinary. */
  async function tuesdayEvenings(workspaceId: string, accountId: string, zone: string) {
    for (const d of ["2026-10-13", "2026-10-20", "2026-10-27", "2026-11-03", "2026-11-10"]) await posted(workspaceId, accountId, `${d}T18:30`, zone, 50);
    for (let i = 0; i < 8; i++) await posted(workspaceId, accountId, `${addDaysKey("2026-09-07", 7 * i)}T09:30`, zone, 10);
  }
  /** Thursdays 6:30 pm in `zone` do best; Monday mornings are ordinary. */
  async function thursdayEvenings(workspaceId: string, accountId: string, zone: string) {
    for (const d of ["2026-10-08", "2026-10-15", "2026-10-22", "2026-10-29", "2026-11-05"]) await posted(workspaceId, accountId, `${d}T18:30`, zone, 50);
    for (let i = 0; i < 8; i++) await posted(workspaceId, accountId, `${addDaysKey("2026-09-07", 7 * i)}T09:30`, zone, 10);
  }
  const labels = (r: Awaited<ReturnType<typeof bestTimeFor>>) => r.recommendations.map((x) => x.label);

  it("pools accounts in different zones with each post in its own account's zone, whichever zone the workspace is in", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-20T00:00:00Z"));

    // An India workspace with a London account and an account that follows India time.
    const india = await workspaceWith("Asia/Kolkata", ["Europe/London", null]);
    const [ldn, follows] = india.accounts;
    await tuesdayEvenings(india.ws.id, ldn!.id, "Europe/London");
    await thursdayEvenings(india.ws.id, follows!.id, "Asia/Kolkata");
    // Pooled (the dashboard, digest and assistant): in India time London's evenings would be 11 pm and midnight.
    expect(labels(await bestTimeFor(india.ws.id, { timeZone: "Asia/Kolkata" }))).toEqual(["Tue 6–9 pm", "Thu 6–9 pm"]);
    // The best-time page with the London account picked shows the same window.
    expect(labels(await bestTimeFor(india.ws.id, { accountIds: [ldn!.id], timeZone: "Asia/Kolkata" }))).toEqual(["Tue 6–9 pm"]);

    // The reverse: a London workspace with an India account and an account that follows London time.
    const uk = await workspaceWith("Europe/London", ["Asia/Kolkata", null]);
    const [indian, followsUk] = uk.accounts;
    await thursdayEvenings(uk.ws.id, indian!.id, "Asia/Kolkata");
    await tuesdayEvenings(uk.ws.id, followsUk!.id, "Europe/London");
    // In London time the India account's evenings would be 1–2 pm.
    expect(labels(await bestTimeFor(uk.ws.id, { timeZone: "Europe/London" }))).toEqual(["Tue 6–9 pm", "Thu 6–9 pm"]);
    expect(labels(await bestTimeFor(uk.ws.id, { accountIds: [indian!.id], timeZone: "Europe/London" }))).toEqual(["Thu 6–9 pm"]);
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
