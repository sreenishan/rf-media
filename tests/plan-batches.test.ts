import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { toJson } from "@/lib/json";
import { aiLimit } from "@/lib/billing/entitlements";
import { getPlan } from "@/lib/billing/plans";
import { createPlanFromInput, makeNextPlanBatch, planSchema, runPlanBatches } from "@/lib/content-plan-create";
import { addDays, PLAN_BATCH_LEAD_DAYS, PLAN_BATCH_POSTS, parsePlanSettings } from "@/lib/content-plan";
import { dayKey } from "@/lib/time";

const LIMIT = aiLimit(getPlan("growth"));
const TZ = "UTC";
const workspaces: string[] = [];

/** A UTC workspace with three accounts and `used` AI generations spent this month. */
async function workspace(used = 0) {
  const user = await db.user.create({ data: { email: `batches${Date.now()}${Math.random()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
  const ws = await db.workspace.create({ data: { name: "Batches WS", ownerUserId: user.id, timezone: TZ } });
  workspaces.push(ws.id);
  await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: user.id, role: "owner" } });
  await db.subscription.create({ data: { workspaceId: ws.id, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
  await db.brandProfile.create({ data: { workspaceId: ws.id, businessName: "Petal & Stem", productsServices: toJson(["Bouquets", "Wedding flowers"]) } });
  const accounts = [];
  for (const platform of ["instagram", "facebook", "linkedin"]) {
    accounts.push((await db.socialAccount.create({ data: { workspaceId: ws.id, platform, platformAccountId: `batch-${platform}-${Date.now()}-${Math.random()}`, username: platform, displayName: platform, isDemo: true } })).id);
  }
  if (used) await db.usageEvent.create({ data: { workspaceId: ws.id, userId: user.id, eventType: "ai_generation", quantity: used } });
  return { workspaceId: ws.id, userId: user.id, accounts };
}

const tomorrow = () => addDays(dayKey(new Date(), TZ), 1);
/** A 30-day plan, one post a day on each of three accounts: 90 posts, more than one batch holds. */
const thirtyDays = (accountIds: string[], startDate = tomorrow()) =>
  planSchema.parse({ accountIds, days: 30, startDate, postsPerDay: 1, categories: ["tip", "faq", "engage"], goal: "engagement", tone: "friendly", language: "English", format: "auto", hashtags: "few", times: ["10:00"] });

/** The plan's posts per day (UTC days, the workspace's), and the plan's settings. */
async function coverage(planId: string) {
  const items = await db.contentItem.findMany({ where: { contentPlanId: planId }, orderBy: { scheduledAt: "asc" } });
  const perDay = new Map<string, number>();
  for (const i of items) perDay.set(dayKey(i.scheduledAt!, TZ), (perDay.get(dayKey(i.scheduledAt!, TZ)) ?? 0) + 1);
  const plan = await db.contentPlan.findUniqueOrThrow({ where: { id: planId } });
  return { items, perDay, settings: parsePlanSettings(plan.settings) };
}
const at = (day: string) => new Date(`${day}T09:00:00Z`);

afterAll(async () => {
  // Leave no drafting jobs behind for other test files that run the drafting queue.
  await db.job.deleteMany({ where: { workspaceId: { in: workspaces } } });
});

describe("long content plans", () => {
  it("makes the first batch of whole days now and the rest before it's due, with no day missed", async () => {
    const w = await workspace();
    const start = tomorrow();
    const { planId, posts } = await createPlanFromInput({ id: w.workspaceId, timezone: TZ }, w.userId, thirtyDays(w.accounts, start));
    expect(posts).toBe(PLAN_BATCH_POSTS);
    let c = await coverage(planId);
    expect([...c.perDay.keys()]).toEqual(Array.from({ length: 20 }, (_, d) => addDays(start, d)));
    expect([...c.perDay.values()].every((n) => n === 3)).toBe(true);
    expect(c.settings.batchEnd).toBe(addDays(start, 20));

    // Not yet: the next batch waits until its posts are PLAN_BATCH_LEAD_DAYS away.
    expect(await makeNextPlanBatch(planId, at(addDays(start, 20 - PLAN_BATCH_LEAD_DAYS - 1)))).toBe("not due");
    expect(await runPlanBatches({ now: at(addDays(start, 20 - PLAN_BATCH_LEAD_DAYS)) })).toEqual({ planBatches: 1 });

    c = await coverage(planId);
    expect(c.items).toHaveLength(90);
    expect([...c.perDay.keys()]).toEqual(Array.from({ length: 30 }, (_, d) => addDays(start, d)));
    expect([...c.perDay.values()].every((n) => n === 3)).toBe(true);
    expect(c.settings.batchEnd).toBeNull();
    expect(c.settings.outline).toHaveLength(90);
    // Every post has its draft queued (and its AI generation set aside).
    expect(await db.job.count({ where: { workspaceId: w.workspaceId, type: "generate_plan_post", status: "queued" } })).toBe(90);
    // Each account's categories keep rotating across the batch boundary: never the same twice in a row.
    for (const accountId of w.accounts) {
      const cats = c.items.filter((i) => i.socialAccountId === accountId).map((i) => c.settings.outline.find((o) => o.id === i.id)!.category);
      for (let k = 1; k < cats.length; k++) expect(cats[k]).not.toBe(cats[k - 1]);
    }
    expect(await makeNextPlanBatch(planId, at(addDays(start, 25)))).toBe("complete");
  });

  it("covers the days it has AI generations for, then says why it stopped, once", async () => {
    // After the first batch's 60 drafts are set aside, 6 generations are left: two more days of 3 posts.
    const w = await workspace(LIMIT - 66);
    const start = tomorrow();
    const { planId } = await createPlanFromInput({ id: w.workspaceId, timezone: TZ }, w.userId, thirtyDays(w.accounts, start));
    expect(await makeNextPlanBatch(planId, at(addDays(start, 17)))).toBe("made");
    let c = await coverage(planId);
    expect(c.items).toHaveLength(66);
    expect(c.settings.batchEnd).toBe(addDays(start, 22));

    expect(await makeNextPlanBatch(planId, at(addDays(start, 19)))).toBe("held");
    expect(await makeNextPlanBatch(planId, at(addDays(start, 19)))).toBe("held");
    c = await coverage(planId);
    expect(c.items).toHaveLength(66);
    expect(c.settings.batchEnd).toBe(addDays(start, 22));
    expect(c.settings.batchNote).toMatch(/next 8 days of this plan need 24 AI drafts and you have 0 left this month/);
    const notes = await db.notification.findMany({ where: { workspaceId: w.workspaceId, userId: w.userId, link: `/app/studio/plan/${planId}` } });
    expect(notes).toHaveLength(1);
    expect(notes[0]!.body).toBe(c.settings.batchNote);

    // With generations again (the month reset, here the usage is removed), the rest is made and the note cleared.
    await db.usageEvent.deleteMany({ where: { workspaceId: w.workspaceId } });
    expect(await makeNextPlanBatch(planId, at(addDays(start, 19)))).toBe("made");
    c = await coverage(planId);
    expect(c.items).toHaveLength(90);
    expect(c.settings.batchNote).toBeNull();
  });

  it("still says how many drafts a plan's first days need when generations are short", async () => {
    const w = await workspace(LIMIT - 59);
    await expect(createPlanFromInput({ id: w.workspaceId, timezone: TZ }, w.userId, thirtyDays(w.accounts))).rejects.toThrow(
      "This plan needs 60 AI drafts for its first 20 days and you have 59 left this month.",
    );
    expect(await db.contentPlan.count({ where: { workspaceId: w.workspaceId } })).toBe(0);
  });

  it("finishes plans made before batches, which stopped at 60 posts", async () => {
    const w = await workspace();
    const start = tomorrow();
    const { planId } = await createPlanFromInput({ id: w.workspaceId, timezone: TZ }, w.userId, thirtyDays(w.accounts, start));
    // As such a plan was saved: no batch fields at all.
    const plan = await db.contentPlan.findUniqueOrThrow({ where: { id: planId } });
    const { batchEnd: _end, batchNote: _note, ...old } = JSON.parse(plan.settings) as Record<string, unknown>;
    await db.contentPlan.update({ where: { id: planId }, data: { settings: toJson(old) } });
    expect(parsePlanSettings(toJson(old)).batchEnd).toBeUndefined();

    expect(await makeNextPlanBatch(planId, at(addDays(start, 10)))).toBe("not due");
    expect(await makeNextPlanBatch(planId, at(addDays(start, 18)))).toBe("made");
    const c = await coverage(planId);
    expect([...c.perDay.keys()]).toEqual(Array.from({ length: 30 }, (_, d) => addDays(start, d)));
    expect(c.items).toHaveLength(90);
  });

  it("makes a batch once when two scheduler runs try at the same time", async () => {
    const w = await workspace();
    const start = tomorrow();
    const { planId } = await createPlanFromInput({ id: w.workspaceId, timezone: TZ }, w.userId, thirtyDays(w.accounts, start));
    const now = at(addDays(start, 18));
    const outcomes = await Promise.all([makeNextPlanBatch(planId, now), makeNextPlanBatch(planId, now)]);
    expect(outcomes.filter((o) => o === "made")).toHaveLength(1);
    expect((await coverage(planId)).items).toHaveLength(90);
  });

  it("leaves short plans as they are", async () => {
    const w = await workspace();
    const input = planSchema.parse({ ...thirtyDays(w.accounts), days: 7 });
    const { planId, posts } = await createPlanFromInput({ id: w.workspaceId, timezone: TZ }, w.userId, input);
    expect(posts).toBe(21);
    expect((await coverage(planId)).settings.batchEnd).toBeNull();
    expect(await makeNextPlanBatch(planId, at(addDays(tomorrow(), 5)))).toBe("complete");
  });
});
