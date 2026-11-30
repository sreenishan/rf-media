import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { impressionsLabel, reachLabel, reachTip, FORMULAS } from "@/lib/analytics/metrics";
import { overview, previousRange, rangeFromParam, rangeOfDays } from "@/lib/analytics/queries";
import { digestWeek, sendWeeklyDigests } from "@/lib/digest/send";
import { composeDigest } from "@/lib/digest/compose";
import { addDaysKey } from "@/lib/time";

/**
 * Results totals, trends and the weekly digest count days on the workspace's own calendar (B19, TZ10),
 * and name summed reach and Instagram views for what they are.
 */
const iso = (d: Date) => d.toISOString();
let n = 0;
const uniq = () => `${Date.now()}-${n++}-${Math.random().toString(36).slice(2, 8)}`;

async function workspace(timeZone: string, platforms: string[] = ["instagram"]) {
  const user = await db.user.create({ data: { email: `results-${uniq()}@results.test`, name: "Results Tester", passwordHash: "x", emailVerifiedAt: new Date() } });
  const ws = await db.workspace.create({ data: { name: `Results ${timeZone}`, ownerUserId: user.id, timezone: timeZone } });
  const member = await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: user.id, role: "owner" } });
  const accounts = [];
  for (const platform of platforms) {
    accounts.push(await db.socialAccount.create({ data: { workspaceId: ws.id, platform, platformAccountId: `r-${uniq()}`, username: platform, displayName: platform } }));
  }
  return { ws, user, member, accounts };
}

const posted = (workspaceId: string, socialAccountId: string, at: string, over: { likes?: number; reach?: number | null; impressions?: number | null } = {}) =>
  db.platformPost.create({ data: { workspaceId, socialAccountId, platformPostId: `p-${uniq()}`, format: "post", publishedAt: new Date(at), reach: 1000, likes: 10, comments: 0, ...over } });

/** One daily row per date key, stored the way the syncs store them: at 00:00 UTC of the platform's date. */
async function dailyRows(workspaceId: string, socialAccountId: string, from: string, count: number, data: { reach?: number; impressions?: number; followers?: number }) {
  for (let i = 0; i < count; i++) {
    await db.accountMetricDaily.create({ data: { workspaceId, socialAccountId, date: new Date(`${addDaysKey(from, i)}T00:00:00Z`), ...data } });
  }
}

describe("periods are whole days on the workspace's calendar", () => {
  // One instant, two calendars: 1:30 am on Wed 11 Nov in India, noon on Tue 10 Nov in Los Angeles.
  const now = new Date("2026-11-10T20:00:00Z");

  it("Asia/Kolkata: the last 7 days are 5–11 Nov, starting at India's midnight", () => {
    const r = rangeFromParam("7", "Asia/Kolkata", now);
    expect([r.fromDay, r.toDay, r.days]).toEqual(["2026-11-05", "2026-11-11", 7]);
    expect(iso(r.from)).toBe("2026-11-04T18:30:00.000Z");
    expect(r.to).toEqual(now);
    const before = previousRange(r);
    expect([before.fromDay, before.toDay]).toEqual(["2026-10-29", "2026-11-04"]);
    expect([iso(before.from), iso(before.to)]).toEqual(["2026-10-28T18:30:00.000Z", "2026-11-04T18:30:00.000Z"]);
  });

  it("America/Los_Angeles: the same moment is still 10 Nov, and the week before crosses the clock change", () => {
    const r = rangeFromParam("7", "America/Los_Angeles", now);
    expect([r.fromDay, r.toDay]).toEqual(["2026-11-04", "2026-11-10"]);
    expect(iso(r.from)).toBe("2026-11-04T08:00:00.000Z");
    // 28 Oct is still daylight time (UTC−7); clocks went back on 1 Nov, so that week is 169 hours long.
    const before = previousRange(r);
    expect([before.fromDay, before.toDay]).toEqual(["2026-10-28", "2026-11-03"]);
    expect([iso(before.from), iso(before.to)]).toEqual(["2026-10-28T07:00:00.000Z", "2026-11-04T08:00:00.000Z"]);
  });

  it("defaults to 30 days and a finished period ends at the next local midnight", () => {
    expect(rangeFromParam("nonsense", "UTC", now).days).toBe(30);
    expect(rangeFromParam("30", "UTC", now).fromDay).toBe("2026-10-12");
    const done = rangeOfDays("2026-11-02", 7, "Asia/Kolkata", now);
    expect([done.toDay, iso(done.to)]).toEqual(["2026-11-08", "2026-11-08T18:30:00.000Z"]);
  });
});

describe("results overview in the workspace's zone", () => {
  it("Asia/Kolkata: posts and daily rows fall in the period by India's dates, not UTC's", async () => {
    const now = new Date("2026-11-10T20:00:00Z"); // 11 Nov, 1:30 am in India
    const { ws, accounts } = await workspace("Asia/Kolkata");
    const ig = accounts[0]!.id;
    // 11:30 pm on 4 Nov in India: the previous period. An hour later it is 5 Nov: this period. Both are 4 Nov in UTC,
    // and both are within the last 7×24 hours.
    await posted(ws.id, ig, "2026-11-04T18:00:00Z");
    await posted(ws.id, ig, "2026-11-04T19:00:00Z", { likes: 20 });
    // 12:30 am on 6 Nov in India (still 5 Nov in UTC): its engagements belong to 6 Nov.
    await posted(ws.id, ig, "2026-11-05T19:00:00Z", { likes: 70 });
    await dailyRows(ws.id, ig, "2026-10-29", 7, { reach: 50, impressions: 80 });
    await dailyRows(ws.id, ig, "2026-11-05", 7, { reach: 100, impressions: 150 });

    const ov = await overview(ws.id, rangeFromParam("7", "Asia/Kolkata", now));
    expect([ov.totals.posts, ov.totals.postsPrev]).toEqual([2, 1]);
    // Rows dated 5–11 Nov (seven of them) against 29 Oct–4 Nov.
    expect(ov.totals.reach).toBe(700);
    expect(ov.totals.reachChange).toBeCloseTo(100);
    expect(ov.trend.map((t) => t.date)).toEqual(["2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08", "2026-11-09", "2026-11-10", "2026-11-11"]);
    expect(ov.trend.map((t) => t.engagements)).toEqual([20, 70, 0, 0, 0, 0, 0]);
  });

  it("America/Los_Angeles: tomorrow's UTC date is not in the period, and evening posts stay on their local day", async () => {
    const now = new Date("2026-11-11T04:00:00Z"); // 8 pm on 10 Nov in Los Angeles; already 11 Nov in UTC
    const { ws, accounts } = await workspace("America/Los_Angeles");
    const ig = accounts[0]!.id;
    await posted(ws.id, ig, "2026-11-04T07:30:00Z"); // 11:30 pm on 3 Nov: the previous period
    await posted(ws.id, ig, "2026-11-04T08:30:00Z", { likes: 20 }); // 12:30 am on 4 Nov: this period
    await posted(ws.id, ig, "2026-11-06T02:00:00Z", { likes: 70 }); // 6 pm on 5 Nov (6 Nov in UTC)
    await dailyRows(ws.id, ig, "2026-10-28", 7, { reach: 200 });
    await dailyRows(ws.id, ig, "2026-11-04", 8, { reach: 100 }); // 4–11 Nov: the row dated 11 Nov is tomorrow here

    const ov = await overview(ws.id, rangeFromParam("7", "America/Los_Angeles", now));
    expect([ov.totals.posts, ov.totals.postsPrev]).toEqual([2, 1]);
    expect(ov.totals.reach).toBe(700);
    expect(ov.totals.reachChange).toBeCloseTo(-50);
    expect(ov.trend.map((t) => t.date)).toEqual(["2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08", "2026-11-09", "2026-11-10"]);
    expect(ov.trend.map((t) => t.engagements)).toEqual([20, 70, 0, 0, 0, 0, 0]);
  });
});

describe("honest names for reach and views", () => {
  it("names daily reach added up as a sum, never as unique reach, and gives the per-day average", async () => {
    const now = new Date("2026-11-10T20:00:00Z");
    const { ws, accounts } = await workspace("Asia/Kolkata");
    await dailyRows(ws.id, accounts[0]!.id, "2026-11-05", 4, { reach: 300 });
    await posted(ws.id, accounts[0]!.id, "2026-11-06T06:00:00Z", { reach: 250 });
    const ov = await overview(ws.id, rangeFromParam("7", "Asia/Kolkata", now));
    expect(ov.totals).toMatchObject({ reach: 1200, reachKind: "daily", reachPerDay: 300 });
    expect(ov.labels.reach).toBe("Daily reach, added up");
    expect(ov.labels.reachTip).toBe(FORMULAS.reachDailySum);
    expect(ov.labels.reachTip).toMatch(/not the number of different people/);
  });

  it("falls back to post reach added up, named as that, when no daily reach is stored", async () => {
    const now = new Date("2026-11-10T20:00:00Z");
    const { ws, accounts } = await workspace("Asia/Kolkata", ["linkedin"]);
    await posted(ws.id, accounts[0]!.id, "2026-11-06T06:00:00Z", { reach: 250 });
    await posted(ws.id, accounts[0]!.id, "2026-11-07T06:00:00Z", { reach: 150 });
    const ov = await overview(ws.id, rangeFromParam("7", "Asia/Kolkata", now));
    expect(ov.totals).toMatchObject({ reach: 400, reachKind: "posts", reachPerDay: null, reachChange: null });
    expect(ov.labels.reach).toBe("Post reach, added up");
  });

  it("labels for every case, including reports saved before the kind was recorded", () => {
    expect(reachLabel("none")).toBe("Reach");
    expect(reachLabel(undefined)).toBe("Reach, added up");
    expect(reachTip(undefined)).toBe(FORMULAS.reachSum);
    expect(impressionsLabel(["linkedin", "facebook"])).toBe("Impressions");
    expect(impressionsLabel(["instagram", "instagram"])).toBe("Views");
    expect(impressionsLabel(["instagram", "linkedin"])).toBe("Views / impressions");
    expect(impressionsLabel([])).toBe("Impressions");
  });

  it("calls the impressions figures views for Instagram alone, and both names when LinkedIn's are mixed in", async () => {
    const now = new Date("2026-11-10T20:00:00Z");
    const { ws, accounts } = await workspace("Asia/Kolkata", ["instagram", "linkedin"]);
    const [ig, li] = accounts;
    await dailyRows(ws.id, ig!.id, "2026-11-05", 3, { reach: 10, impressions: 40 });
    await dailyRows(ws.id, li!.id, "2026-11-05", 3, { impressions: 60 });
    const range = rangeFromParam("7", "Asia/Kolkata", now);
    const both = await overview(ws.id, range);
    expect(both.totals.impressions).toBe(300);
    expect(both.labels.impressions).toBe("Views / impressions");
    expect((await overview(ws.id, range, [ig!.id])).labels.impressions).toBe("Views");
    expect((await overview(ws.id, range, [li!.id])).labels.impressions).toBe("Impressions");
  });

  it("the digest prints the reach figure under its honest name", () => {
    const { text } = composeDigest({
      userName: "Asha",
      workspaceName: "Sunrise Bakery",
      periodLabel: "23 Nov – 29 Nov",
      isDemo: false,
      kpis: { posts: 1, postsPrev: 1, reach: 700, reachLabel: "Daily reach, added up", reachChange: -29, engagementRate: null, engagementRateChange: null, followerChange: null, clicks: 0, clicksChange: null, leads: 0, leadsPrev: 0, wonRevenue: 0 },
      advisor: { headline: "h", suggestion: null },
      upcoming: [],
      links: { dashboard: "d", calendar: "c", settings: "s", unsubscribe: "u" },
    });
    expect(text).toContain("- Daily reach, added up: 700 (down 29% vs the week before)");
  });
});

describe("the weekly digest's week is the workspace's own Monday to Sunday", () => {
  it("Asia/Kolkata: due at 8 am on Monday, covering Mon 23 – Sun 29 Nov from India's midnight", () => {
    const week = digestWeek("Asia/Kolkata", new Date("2026-11-30T02:30:00Z"));
    expect(week.due).toBe(true);
    expect([week.range.fromDay, week.range.toDay]).toEqual(["2026-11-23", "2026-11-29"]);
    expect([iso(week.range.from), iso(week.range.to)]).toEqual(["2026-11-22T18:30:00.000Z", "2026-11-29T18:30:00.000Z"]);
    expect(iso(week.weekStart)).toBe("2026-11-29T18:30:00.000Z");
    // Tuesday still catches up after a failed Monday; from Wednesday it waits for next week.
    expect(digestWeek("Asia/Kolkata", new Date("2026-12-01T02:30:00Z")).due).toBe(true);
    expect(digestWeek("Asia/Kolkata", new Date("2026-12-02T02:30:00Z")).due).toBe(false);
    expect(digestWeek("Asia/Kolkata", new Date("2026-11-29T02:30:00Z")).due).toBe(false);
  });

  it("America/Los_Angeles: not due while it is still Sunday there; due a day later for the same Mon–Sun week", () => {
    // Monday 02:30 UTC is Sunday 6:30 pm in Los Angeles: the week isn't over.
    expect(digestWeek("America/Los_Angeles", new Date("2026-11-30T02:30:00Z")).due).toBe(false);
    const week = digestWeek("America/Los_Angeles", new Date("2026-12-01T02:30:00Z")); // Monday 6:30 pm
    expect(week.due).toBe(true);
    expect([week.range.fromDay, week.range.toDay]).toEqual(["2026-11-23", "2026-11-29"]);
    expect([iso(week.range.from), iso(week.range.to)]).toEqual(["2026-11-23T08:00:00.000Z", "2026-11-30T08:00:00.000Z"]);
  });

  /** A workspace that can receive digests, with posts either side of each edge of its week of 23–29 Nov 2026. */
  async function digestWorkspace(timeZone: string, edges: { beforeWeek: string; firstInWeek: string; lastInWeek: string; afterWeek: string }) {
    const made = await workspace(timeZone);
    const real = new Date();
    await db.subscription.create({ data: { workspaceId: made.ws.id, planId: "growth", status: "trialing", currentPeriodStart: real, currentPeriodEnd: new Date(real.getTime() + 14 * 86400_000) } });
    const ig = made.accounts[0]!.id;
    for (const at of Object.values(edges)) await posted(made.ws.id, ig, at);
    // The week before: reach 100 a day; last week: 71 a day (29% less).
    await dailyRows(made.ws.id, ig, "2026-11-16", 7, { reach: 100 });
    await dailyRows(made.ws.id, ig, "2026-11-23", 7, { reach: 71 });
    await dailyRows(made.ws.id, ig, "2026-11-30", 2, { reach: 5000 }); // this week: not last week's
    const mails = () => db.emailOutbox.findMany({ where: { to: made.user.email }, orderBy: { createdAt: "asc" } });
    return { ...made, mails };
  }

  it("America/Los_Angeles: sent on its Monday, once, with last week's numbers cut at Pacific midnights", async () => {
    const la = await digestWorkspace("America/Los_Angeles", {
      beforeWeek: "2026-11-23T07:30:00Z", // Sun 22 Nov, 11:30 pm
      firstInWeek: "2026-11-23T08:30:00Z", // Mon 23 Nov, 12:30 am
      lastInWeek: "2026-11-30T07:30:00Z", // Sun 29 Nov, 11:30 pm (already Monday in UTC)
      afterWeek: "2026-11-30T08:30:00Z", // Mon 30 Nov, 12:30 am
    });
    await sendWeeklyDigests(new Date("2026-11-30T02:30:00Z")); // Sunday evening there
    expect(await la.mails()).toHaveLength(0);

    await sendWeeklyDigests(new Date("2026-12-01T02:30:00Z")); // Monday evening there
    const [mail, ...rest] = await la.mails();
    expect(rest).toHaveLength(0);
    expect(mail!.text).toContain("did last week (23 Nov – 29 Nov)");
    expect(mail!.text).toContain("- Posts published: 2 (1 the week before)");
    expect(mail!.text).toContain("- Daily reach, added up: 497 (down 29% vs the week before)");
    expect(mail!.subject).toMatch(/reach down 29%$/);

    // The next day's run (Tuesday there) and the rest of the week send nothing more; next Monday does.
    for (const at of ["2026-12-02T02:30:00Z", "2026-12-03T02:30:00Z", "2026-12-07T02:30:00Z"]) await sendWeeklyDigests(new Date(at));
    expect(await la.mails()).toHaveLength(1);
    await sendWeeklyDigests(new Date("2026-12-08T02:30:00Z"));
    expect(await la.mails()).toHaveLength(2);
  });

  it("Asia/Kolkata: sent on Monday morning with the week cut at India's midnights", async () => {
    const india = await digestWorkspace("Asia/Kolkata", {
      beforeWeek: "2026-11-22T18:00:00Z", // Sun 22 Nov, 11:30 pm
      firstInWeek: "2026-11-22T19:00:00Z", // Mon 23 Nov, 12:30 am (still Sunday in UTC)
      lastInWeek: "2026-11-29T18:00:00Z", // Sun 29 Nov, 11:30 pm
      afterWeek: "2026-11-29T19:00:00Z", // Mon 30 Nov, 12:30 am (still Sunday in UTC)
    });
    await sendWeeklyDigests(new Date("2026-11-30T02:30:00Z")); // Monday, 8 am
    const mails = await india.mails();
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toContain("did last week (23 Nov – 29 Nov)");
    expect(mails[0]!.text).toContain("- Posts published: 2 (1 the week before)");
    expect(mails[0]!.text).toContain("- Daily reach, added up: 497 (down 29% vs the week before)");
    // A member who missed Monday's run (say it failed for them) is caught up on Tuesday, with the same week.
    await db.workspaceMember.update({ where: { id: india.member.id }, data: { lastDigestSentAt: null } });
    await sendWeeklyDigests(new Date("2026-12-01T02:30:00Z"));
    const again = await india.mails();
    expect(again).toHaveLength(2);
    expect(again[1]!.text).toContain("did last week (23 Nov – 29 Nov)");
  });
});
