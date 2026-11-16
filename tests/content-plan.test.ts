import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { toJson } from "@/lib/json";
import { enqueue } from "@/lib/jobs/queue";
import { runDueJobs, runPlanDrafts } from "@/lib/jobs/runner";
import {
  MAX_PLAN_POSTS,
  PLAN_CATEGORIES,
  applyHashtagPref,
  assignTopics,
  planFormat,
  planSlots,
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
    const slots = planSlots({ startDate: "2026-11-09", days: 7, postsPerDay: 1, accounts, format: "auto", categories: cats("tip", "faq", "engage"), times: [], best: [] });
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
    const slots = planSlots({ startDate: "2026-11-09", days: 1, postsPerDay: 1, accounts, format: "carousel", categories: cats("tip"), times: [], best: [] });
    expect(slots.map((s) => s.format)).toEqual(["carousel", planFormat("linkedin", "carousel")]);
    expect(planFormat("facebook", "auto")).toBe("post");
  });

  it("caps a plan at the maximum number of posts", () => {
    const four = [...accounts, { id: "c", platform: "facebook" }, { id: "d", platform: "linkedin" }];
    const slots = planSlots({ startDate: "2026-11-09", days: 30, postsPerDay: 3, accounts: four, format: "auto", categories: cats("tip"), times: [], best: [] });
    expect(slots).toHaveLength(MAX_PLAN_POSTS);
    expect(new Set(slots.map((s) => s.index)).size).toBe(MAX_PLAN_POSTS);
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
});

describe("content plan topics", () => {
  const slots = planSlots({ startDate: "2026-11-09", days: 4, postsPerDay: 1, accounts: [accounts[0]!], format: "auto", categories: cats("tip", "faq"), times: [], best: [] });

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
    const many = planSlots({ startDate: "2026-11-09", days: 15, postsPerDay: 2, accounts, format: "auto", categories: pillars, times: [], best: [] });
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
