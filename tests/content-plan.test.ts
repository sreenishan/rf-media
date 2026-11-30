import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { toJson } from "@/lib/json";
import { enqueue } from "@/lib/jobs/queue";
import { runDueJobs, runPlanDrafts } from "@/lib/jobs/runner";
import { bestSlotsByAccount, createPlanFromInput, planSchema } from "@/lib/content-plan-create";
import { addDaysKey, zonedWallTimeToUtc } from "@/lib/time";
import {
  PLAN_BATCH_POSTS,
  PLAN_CATEGORIES,
  applyHashtagPref,
  assignTopics,
  planFormat,
  planSlots,
  takeBatch,
  timesForDay,
  type OutlineEntry,
  type PlanCategory,
  type PlanSettings,
} from "@/lib/content-plan";

const cats = (...keys: string[]): PlanCategory[] => keys.map((k) => ({ ...PLAN_CATEGORIES.find((c) => c.key === k)! }));
const accounts = [
  { id: "a", platform: "instagram" },
  { id: "b", platform: "linkedin" },
];

describe("content plan slots", () => {
  it("gives every account its posts each day and rotates categories without repeats", () => {
    const slots = planSlots({ startDate: "2026-11-09", days: 7, postsPerDay: 1, accounts, format: "auto", categories: cats("tip", "faq", "engage"), times: [] });
    expect(slots).toHaveLength(14);
    for (const id of ["a", "b"]) {
      const mine = slots.filter((s) => s.accountId === id);
      expect(mine.map((s) => s.date)).toEqual(["2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14", "2026-11-15"]);
      for (let i = 1; i < mine.length; i++) expect(mine[i]!.category.key).not.toBe(mine[i - 1]!.category.key);
      // An even mix: each of the 3 categories 2 or 3 times in 7 posts.
      for (const k of ["tip", "faq", "engage"]) expect(mine.filter((s) => s.category.key === k).length).toBeGreaterThanOrEqual(2);
    }
    // Two accounts posting in the same slot get different categories (so different topics).
    for (let d = 0; d < 7; d++) expect(slots[d * 2]!.category.key).not.toBe(slots[d * 2 + 1]!.category.key);
  });

  it("uses each platform's main format unless the chosen one is supported", () => {
    const slots = planSlots({ startDate: "2026-11-09", days: 1, postsPerDay: 1, accounts, format: "carousel", categories: cats("tip"), times: [] });
    expect(slots.map((s) => s.format)).toEqual(["carousel", planFormat("linkedin", "carousel")]);
    expect(planFormat("facebook", "auto")).toBe("post");
  });

  it("plans every day of a long plan, and makes it in batches of whole days", () => {
    const four = [...accounts, { id: "c", platform: "facebook" }, { id: "d", platform: "linkedin" }];
    const slots = planSlots({ startDate: "2026-11-09", days: 30, postsPerDay: 3, accounts: four, format: "auto", categories: cats("tip"), times: [] });
    expect(slots).toHaveLength(30 * 3 * 4);
    expect(new Set(slots.map((s) => s.index)).size).toBe(slots.length);
    expect(slots.at(-1)!.date).toBe("2026-12-08");
    // 12 posts a day: 5 whole days fit in a batch of 60, and the next batch starts on day 6.
    const first = takeBatch(slots);
    expect(first.slots).toHaveLength(PLAN_BATCH_POSTS);
    expect(first.next).toBe("2026-11-14");
    expect(takeBatch(slots, 20)).toEqual({ slots: slots.slice(0, 12), next: "2026-11-10" });
    expect(takeBatch(slots, 11)).toEqual({ slots: [], next: "2026-11-09" });
    expect(takeBatch(slots.slice(-12))).toEqual({ slots: slots.slice(-12), next: null });
  });

  it("picks times: chosen first, then that weekday's best windows, then defaults", () => {
    expect(timesForDay("2026-11-09", 2, ["18:30", "09:15"], [])).toEqual([
      { time: "09:15", reason: "chosen" },
      { time: "18:30", reason: "chosen" },
    ]);
    // 2026-11-09 is a Monday (day 1). Monday's best window wins, then the next best overall.
    const best = [
      { day: 3, hour: 12 },
      { day: 1, hour: 18 },
    ];
    expect(timesForDay("2026-11-09", 2, [], best)).toEqual([
      { time: "12:00", reason: "best" },
      { time: "18:00", reason: "best" },
    ]);
    expect(timesForDay("2026-11-09", 1, [], best)).toEqual([{ time: "18:00", reason: "best" }]);
    expect(timesForDay("2026-11-09", 2, [], [])).toEqual([
      { time: "10:00", reason: "default" },
      { time: "18:00", reason: "default" },
    ]);
  });

  it("gives each account its own best times, and chosen times to every account alike", () => {
    // 2026-11-10 is a Tuesday. a does best on Tuesday evenings, b at noon on Thursdays, c has no data yet.
    const three = [
      { id: "a", platform: "instagram", best: [{ day: 2, hour: 18 }] },
      { id: "b", platform: "linkedin", best: [{ day: 4, hour: 12 }] },
      { id: "c", platform: "facebook" },
    ];
    const base = { startDate: "2026-11-10", days: 1, postsPerDay: 2, accounts: three, format: "auto", categories: cats("tip", "faq") };
    const slots = planSlots({ ...base, times: [] });
    expect(slots.map((s) => [s.accountId, s.date, s.time, s.timeReason])).toEqual([
      ["a", "2026-11-10", "10:00", "default"],
      ["b", "2026-11-10", "10:00", "default"],
      ["c", "2026-11-10", "10:00", "default"],
      ["a", "2026-11-10", "18:00", "best"],
      ["b", "2026-11-10", "12:00", "best"],
      ["c", "2026-11-10", "18:00", "default"],
    ]);
    expect(planSlots({ ...base, times: ["09:30"] }).map((s) => [s.accountId, s.time, s.timeReason])).toEqual([
      ["a", "09:30", "chosen"],
      ["b", "09:30", "chosen"],
      ["c", "09:30", "chosen"],
    ]);
  });
});

describe("content plan topics", () => {
  const slots = planSlots({ startDate: "2026-11-09", days: 4, postsPerDay: 1, accounts: [accounts[0]!], format: "auto", categories: cats("tip", "faq"), times: [] });

  it("keeps distinct AI topics and replaces repeats and missing ones with templates", () => {
    const ai = [
      { title: "Three ways to keep roses fresh longer", angle: "Tips" },
      { title: "Three ways to keep your roses fresh longer", angle: "Near-duplicate" },
      { title: "How to order a bouquet for delivery", angle: "FAQ" },
    ];
    const topics = assignTopics(slots, ai, ["Bouquets", "Wedding flowers"], []);
    expect(topics).toHaveLength(4);
    expect(topics.map((t) => t.source)).toEqual(["ai", "template", "ai", "template"]);
    expect(new Set(topics.map((t) => t.title.toLowerCase())).size).toBe(4);
  });

  it("writes varied template topics for content pillars without running out", () => {
    const pillars: PlanCategory[] = ["Product & services", "Behind the scenes", "Offers", "Education"].map((label, i) => ({ key: `pillar:${i}`, label, hint: label, pillarId: String(i) }));
    const many = planSlots({ startDate: "2026-11-09", days: 15, postsPerDay: 2, accounts, format: "auto", categories: pillars, times: [] });
    const topics = assignTopics(many, [], ["Weekend brunch", "Specialty coffee", "Vegan bowls"], []);
    expect(new Set(topics.map((t) => t.title.toLowerCase())).size).toBe(many.length);
    expect(topics.some((t) => /\(part \d+\)/.test(t.title))).toBe(false);
    expect(topics[0]!.title).toContain(many[0]!.category.label);
  });

  it("avoids titles the workspace used recently", () => {
    const topics = assignTopics(slots, [{ title: "Spotlight on bouquets", angle: "" }], ["Bouquets"], ["Spotlight on bouquets", "A quick tip about Bouquets"]);
    expect(topics[0]!.title).not.toMatch(/spotlight on bouquets/i);
    expect(topics.every((t) => t.title !== "A quick tip about Bouquets")).toBe(true);
  });

  it("applies the hashtag preference", () => {
    const tags = ["#flowers", "roses", "Chennai Florist", "gifts", "love", "roses"];
    expect(applyHashtagPref(tags, "none", "instagram")).toEqual([]);
    expect(applyHashtagPref(tags, "few", "instagram")).toEqual(["flowers", "roses", "ChennaiFlorist"]);
    expect(applyHashtagPref(tags, "recommended", "linkedin").length).toBeLessThanOrEqual(5);
  });
});

describe("content plan drafting jobs", () => {
  let workspaceId: string;
  let userId: string;
  let accountId: string;

  beforeAll(async () => {
    const user = await db.user.create({ data: { email: `plan${Date.now()}@example.test`, name: "Planner", passwordHash: "x", emailVerifiedAt: new Date() } });
    userId = user.id;
    const ws = await db.workspace.create({ data: { name: "Plan WS", ownerUserId: user.id } });
    workspaceId = ws.id;
    await db.workspaceMember.create({ data: { workspaceId, userId, role: "owner" } });
    await db.subscription.create({ data: { workspaceId, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
    await db.brandProfile.create({ data: { workspaceId, businessName: "Petal & Stem", category: "Florist", productsServices: toJson(["Bouquets"]) } });
    const acc = await db.socialAccount.create({ data: { workspaceId, platform: "linkedin", platformAccountId: `demo-${Date.now()}`, username: "demo", displayName: "Demo", isDemo: true } });
    accountId = acc.id;
  });

  async function makePlan(n: number, hashtags: PlanSettings["hashtags"] = "few") {
    const plan = await db.contentPlan.create({ data: { workspaceId, createdById: userId, name: "Test plan", startDate: "2026-11-09", days: 7, postsPerDay: 1, settings: "{}" } });
    const outline: OutlineEntry[] = [];
    for (let i = 0; i < n; i++) {
      const item = await db.contentItem.create({
        data: { workspaceId, createdById: userId, socialAccountId: accountId, contentPlanId: plan.id, title: `Bouquet care tip ${i + 1}`, format: "post", status: "idea", scheduledAt: new Date(Date.now() + (i + 1) * 86400_000), aiAssisted: true },
      });
      outline.push({ id: item.id, title: item.title, angle: "How to keep a bouquet fresh", category: "Educational tip", pillarId: null, why: "Educational tip.", source: "template" });
      await enqueue("generate_plan_post", `plan-draft:${item.id}`, { contentId: item.id }, { workspaceId, maxAttempts: 3 });
    }
    const settings: Partial<PlanSettings> = { goal: "engagement", tone: "friendly", language: "English", hashtags, outline };
    await db.contentPlan.update({ where: { id: plan.id }, data: { settings: toJson(settings) } });
    return { plan, ids: outline.map((o) => o.id) };
  }

  it("fills each placeholder with a draft once, records usage, and never publishes", async () => {
    const { plan, ids } = await makePlan(3);
    // Regular job runs leave AI drafting alone, so "Publish now" never waits on it.
    await runDueJobs(20);
    expect(await db.contentItem.count({ where: { contentPlanId: plan.id, status: "idea" } })).toBe(3);

    await runPlanDrafts({ budgetMs: 10_000 });
    const items = await db.contentItem.findMany({ where: { id: { in: ids } } });
    for (const item of items) {
      expect(item.status).toBe("draft");
      expect(item.caption.length).toBeGreaterThan(20);
      expect(JSON.parse(item.hashtags).length).toBeLessThanOrEqual(3);
      expect(item.scheduledAt).not.toBeNull();
      expect(item.publishedAt).toBeNull();
    }
    expect(await db.contentVersion.count({ where: { contentItemId: { in: ids } } })).toBe(3);
    expect(await db.usageEvent.count({ where: { workspaceId, eventType: "ai_generation" } })).toBe(3);

    // Running again (or a re-armed job) doesn't regenerate or overwrite edits.
    await db.contentItem.update({ where: { id: ids[0]! }, data: { caption: "Edited by hand" } });
    for (const id of ids) await enqueue("generate_plan_post", `plan-draft:${id}`, { contentId: id }, { rearm: true });
    await runPlanDrafts({ budgetMs: 10_000 });
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: ids[0]! } })).caption).toBe("Edited by hand");
    expect(await db.usageEvent.count({ where: { workspaceId, eventType: "ai_generation" } })).toBe(3);
  });

  it("stops without retrying when the monthly AI limit is used up, and says why", async () => {
    await db.usageEvent.create({ data: { workspaceId, userId, eventType: "ai_generation", quantity: 100_000, metadata: "{}" } });
    const { ids } = await makePlan(1);
    await runPlanDrafts({ budgetMs: 10_000 });
    const item = await db.contentItem.findUniqueOrThrow({ where: { id: ids[0]! } });
    expect(item.status).toBe("idea");
    expect(item.lastError).toMatch(/AI generations/);
    expect(item.lastError).not.toMatch(/Retrying/);
    const job = await db.job.findUniqueOrThrow({ where: { idempotencyKey: `plan-draft:${ids[0]}` } });
    expect(job.status).toBe("dead");
  });
});

describe("content plans across time zones", () => {
  afterEach(() => vi.useRealTimers());

  /** A workspace in `timeZone` that can make plans, with one account per entry of `zones` (null: follows the workspace). */
  async function workspaceWith(timeZone: string, zones: (string | null)[]) {
    const user = await db.user.create({ data: { email: `planzone${Date.now()}${Math.random()}@example.test`, name: "Planner", passwordHash: "x", emailVerifiedAt: new Date() } });
    const ws = await db.workspace.create({ data: { name: "Zones WS", ownerUserId: user.id, timezone: timeZone } });
    await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: user.id, role: "owner" } });
    await db.subscription.create({ data: { workspaceId: ws.id, planId: "growth", status: "trialing", currentPeriodStart: new Date("2026-10-01T00:00:00Z"), currentPeriodEnd: new Date("2030-01-01T00:00:00Z") } });
    await db.brandProfile.create({ data: { workspaceId: ws.id, businessName: "Petal & Stem", productsServices: toJson(["Bouquets"]) } });
    const accounts = [];
    for (const [i, zone] of zones.entries()) {
      accounts.push(await db.socialAccount.create({ data: { workspaceId: ws.id, platform: "linkedin", platformAccountId: `zone-${i}-${Date.now()}-${Math.random()}`, username: `z${i}`, displayName: `Z${i}`, isDemo: true, timezone: zone } }));
    }
    return { userId: user.id, ws, accounts };
  }

  const input = (accountIds: string[], times: string[]) =>
    planSchema.parse({ accountIds, days: 7, startDate: "2026-10-22", postsPerDay: 1, categories: ["tip", "faq"], goal: "engagement", tone: "friendly", language: "English", format: "auto", hashtags: "few", times });
  const days = ["2026-10-22", "2026-10-23", "2026-10-24", "2026-10-25", "2026-10-26", "2026-10-27", "2026-10-28"];
  /** London's clocks go back on Sun 25 Oct 2026: before it, London time is UTC+1. */
  const london = (hour: number) => days.map((d) => `${d}T${String(d < "2026-10-25" ? hour - 1 : hour).padStart(2, "0")}:00:00.000Z`);

  /** An account's post times in the plan, in order, as UTC instants. */
  async function timesOf(planId: string, accountId: string) {
    const items = await db.contentItem.findMany({ where: { contentPlanId: planId, socialAccountId: accountId }, orderBy: { scheduledAt: "asc" } });
    return items.map((i) => i.scheduledAt!.toISOString());
  }

  /** Leaves no drafting jobs behind for other test files that run the drafting queue. */
  async function cleanUp(planId: string) {
    const ids = (await db.contentItem.findMany({ where: { contentPlanId: planId }, select: { id: true } })).map((i) => `plan-draft:${i.id}`);
    await db.job.deleteMany({ where: { idempotencyKey: { in: ids } } });
  }

  it("times each account's posts in its own zone, across the clocks going back on 25 Oct 2026", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-20T06:00:00Z"));
    // An India workspace with a London account and an account that follows the workspace.
    const india = await workspaceWith("Asia/Kolkata", ["Europe/London", null]);
    const [ldn, follows] = india.accounts;
    const a = await createPlanFromInput({ id: india.ws.id, timezone: "Asia/Kolkata" }, india.userId, input([ldn!.id, follows!.id], ["10:00"]));
    // 10:00 for each audience: London's moves an hour in UTC with its clocks, India's (04:30Z) never does.
    expect(await timesOf(a.planId, ldn!.id)).toEqual(london(10));
    expect(await timesOf(a.planId, follows!.id)).toEqual(days.map((d) => `${d}T04:30:00.000Z`));
    await cleanUp(a.planId);

    // The reverse: a London workspace with an India account and an account that follows London.
    const uk = await workspaceWith("Europe/London", ["Asia/Kolkata", null]);
    const [indian, followsUk] = uk.accounts;
    const b = await createPlanFromInput({ id: uk.ws.id, timezone: "Europe/London" }, uk.userId, input([indian!.id, followsUk!.id], ["10:00"]));
    expect(await timesOf(b.planId, indian!.id)).toEqual(days.map((d) => `${d}T04:30:00.000Z`));
    expect(await timesOf(b.planId, followsUk!.id)).toEqual(london(10));
    await cleanUp(b.planId);
  });

  it("finds each account's best times in its own zone and plans its posts in them", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-20T06:00:00Z"));
    const { ws, userId, accounts } = await workspaceWith("Asia/Kolkata", ["Europe/London", null]);
    const [ldn, follows] = accounts;
    let n = 0;
    const posted = (accountId: string, wall: string, zone: string, likes: number) =>
      db.platformPost.create({ data: { workspaceId: ws.id, socialAccountId: accountId, platformPostId: `bt-${n++}-${Math.random()}`, format: "post", publishedAt: zonedWallTimeToUtc(wall, zone), reach: 1000, likes, comments: 0 } });
    // The London account does best on Tuesdays at 6:30 pm London time, the other on Thursdays at 6:30 pm India time.
    for (const day of ["2026-09-22", "2026-09-29", "2026-10-06", "2026-10-13"]) await posted(ldn!.id, `${day}T18:30`, "Europe/London", 50);
    for (const day of ["2026-09-24", "2026-10-01", "2026-10-08", "2026-10-15"]) await posted(follows!.id, `${day}T18:30`, "Asia/Kolkata", 50);
    // Ordinary posts on Monday mornings.
    for (let i = 0; i < 10; i++) {
      const day = addDaysKey("2026-08-03", 7 * i);
      await posted(ldn!.id, `${day}T09:30`, "Europe/London", 10);
      await posted(follows!.id, `${day}T09:30`, "Asia/Kolkata", 10);
    }
    // In India time London's evenings would be 11 pm, and in London time the other account's would be the afternoon.
    const best = await bestSlotsByAccount(ws.id, accounts, "Asia/Kolkata");
    expect(best.get(ldn!.id)).toEqual([{ day: 2, hour: 18 }]);
    expect(best.get(follows!.id)).toEqual([{ day: 4, hour: 18 }]);

    const plan = await createPlanFromInput({ id: ws.id, timezone: "Asia/Kolkata" }, userId, input([ldn!.id, follows!.id], []));
    expect(await timesOf(plan.planId, ldn!.id)).toEqual(london(18));
    expect(await timesOf(plan.planId, follows!.id)).toEqual(days.map((d) => `${d}T12:30:00.000Z`));
    await cleanUp(plan.planId);
  });
});
