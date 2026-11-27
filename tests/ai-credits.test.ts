import { beforeEach, describe, expect, it, vi } from "vitest";

// No AI service in tests: structured calls (plan outline, automatic fix and photo) answer null unless a test
// says otherwise, and drafts use the offline template. The draft writer can be told to change its post mid-call.
const structured = vi.hoisted(() => ({ call: vi.fn(async (..._args: unknown[]): Promise<unknown> => null), editDuring: new Set<string>() }));
vi.mock("@/lib/ai/structured", () => ({ structuredCall: (...args: unknown[]) => structured.call(...args) }));
vi.mock("@/lib/ai/generate", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/ai/generate")>();
  return {
    ...real,
    generateContent: async (...args: Parameters<typeof real.generateContent>) => {
      const res = await real.generateContent(...args);
      // Someone edits the post while the AI is writing it.
      for (const id of structured.editDuring) await db.contentItem.update({ where: { id }, data: { status: "draft", caption: "Written by hand meanwhile" } });
      return res;
    },
  };
});

import { db } from "@/lib/db";
import { toJson } from "@/lib/json";
import { enqueue } from "@/lib/jobs/queue";
import { runPlanDrafts } from "@/lib/jobs/runner";
import { AI_SET_ASIDE_MESSAGE, aiCreditsLeft, aiLimit, assertCan } from "@/lib/billing/entitlements";
import { getPlan } from "@/lib/billing/plans";
import { createPlanFromInput, planSchema } from "@/lib/content-plan-create";
import { draftPlanPost } from "@/lib/content-plan-run";
import { automatePlanPost } from "@/lib/plan-automation";
import { addDaysKey, dayKey } from "@/lib/time";

const LIMIT = aiLimit(getPlan("growth"));
const aiUsed = (workspaceId: string) => db.usageEvent.aggregate({ where: { workspaceId, eventType: "ai_generation" }, _sum: { quantity: true } }).then((a) => a._sum.quantity ?? 0);

/** A workspace with `used` AI generations spent this month and one account. */
async function workspace(used: number, mode: "approval" | "automatic" = "approval") {
  const user = await db.user.create({ data: { email: `credits${Date.now()}${Math.random()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
  const ws = await db.workspace.create({ data: { name: "Credits WS", ownerUserId: user.id, automationMode: mode } });
  await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: user.id, role: "owner" } });
  await db.subscription.create({ data: { workspaceId: ws.id, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
  await db.brandProfile.create({ data: { workspaceId: ws.id, businessName: "Petal & Stem", productsServices: toJson(["Bouquets"]) } });
  const account = await db.socialAccount.create({ data: { workspaceId: ws.id, platform: "linkedin", platformAccountId: `credits-${Date.now()}-${Math.random()}`, username: "c", displayName: "C", isDemo: true } });
  if (used) await db.usageEvent.create({ data: { workspaceId: ws.id, userId: user.id, eventType: "ai_generation", quantity: used } });
  return { workspaceId: ws.id, userId: user.id, accountId: account.id, timezone: ws.timezone };
}

/** A plan with `n` idea posts, each with its drafting job queued (as createPlanFromInput leaves them). */
async function ideas(w: Awaited<ReturnType<typeof workspace>>, n: number, title = "Bouquet care tip") {
  const plan = await db.contentPlan.create({ data: { workspaceId: w.workspaceId, createdById: w.userId, name: "Care plan", startDate: "2026-12-01", days: 7, postsPerDay: 1, settings: toJson({ language: "English" }) } });
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const item = await db.contentItem.create({
      data: { workspaceId: w.workspaceId, createdById: w.userId, socialAccountId: w.accountId, contentPlanId: plan.id, title: `${title} ${i + 1}`, format: "post", status: "idea", scheduledAt: new Date(Date.now() + (i + 2) * 86400_000), aiAssisted: true },
    });
    await enqueue("generate_plan_post", `plan-draft:${item.id}`, { contentId: item.id }, { workspaceId: w.workspaceId, maxAttempts: 3 });
    ids.push(item.id);
  }
  return { planId: plan.id, ids };
}

const planInput = (w: { accountId: string; timezone: string }) =>
  planSchema.parse({ accountIds: [w.accountId], days: 7, startDate: addDaysKey(dayKey(new Date(), w.timezone), 1), postsPerDay: 1, categories: ["tip", "faq"], goal: "engagement", tone: "friendly", language: "English", format: "auto", hashtags: "few", times: ["10:00"] });

beforeEach(() => {
  structured.call.mockReset();
  structured.call.mockResolvedValue(null);
  structured.editDuring.clear();
});

describe("AI generations set aside for content-plan drafts", () => {
  it("keeps the generations queued drafts need away from other AI use, but not from the drafts", async () => {
    const w = await workspace(LIMIT - 2);
    await ideas(w, 2);
    expect(await aiCreditsLeft(w.workspaceId, getPlan("growth"))).toEqual({ used: LIMIT - 2, reserved: 2, left: 0 });
    await expect(assertCan(w.workspaceId, { meter: "ai_generation" })).rejects.toThrow(AI_SET_ASIDE_MESSAGE);
    await expect(assertCan(w.workspaceId, { meter: "ai_generation", planDraft: true })).resolves.toBeTruthy();

    // Both drafts are written, each counted once, and nothing is left set aside.
    await runPlanDrafts({ budgetMs: 10_000 });
    expect(await db.contentItem.count({ where: { workspaceId: w.workspaceId, status: "draft" } })).toBe(2);
    expect(await aiUsed(w.workspaceId)).toBe(LIMIT);
    expect((await aiCreditsLeft(w.workspaceId, getPlan("growth"))).reserved).toBe(0);
  });

  it("won't make a plan that counts on generations another plan's drafts have set aside", async () => {
    const short = await workspace(LIMIT - 8);
    await ideas(short, 2);
    // 8 left, 2 of them set aside: a 7-post plan doesn't fit, and nothing is saved.
    await expect(createPlanFromInput({ id: short.workspaceId, timezone: short.timezone }, short.userId, planInput(short))).rejects.toThrow(
      /needs 7 AI drafts and you have 6 left this month \(2 more are set aside/,
    );
    expect(await db.contentPlan.count({ where: { workspaceId: short.workspaceId } })).toBe(1);
    await db.job.deleteMany({ where: { workspaceId: short.workspaceId } });

    // 9 left, 2 set aside: a 7-post plan fits exactly. Its outline uses template topics, so it doesn't take a generation a draft needs.
    const w = await workspace(LIMIT - 9);
    await ideas(w, 2);
    const made = await createPlanFromInput({ id: w.workspaceId, timezone: w.timezone }, w.userId, planInput(w));
    expect(made.posts).toBe(7);
    expect(structured.call).not.toHaveBeenCalled();
    expect((await aiCreditsLeft(w.workspaceId, getPlan("growth"))).reserved).toBe(9);

    // Every draft of both plans gets written.
    await runPlanDrafts({ budgetMs: 20_000 });
    expect(await db.contentItem.count({ where: { workspaceId: w.workspaceId, status: "idea" } })).toBe(0);
    expect(await aiUsed(w.workspaceId)).toBe(LIMIT);
  });

  it("counts the AI outline of a new plan when there's a generation to spare for it", async () => {
    const w = await workspace(0);
    structured.call.mockResolvedValueOnce({ data: { topics: [{ title: "Keep roses fresh", angle: "Three steps." }] }, provider: "anthropic", model: "test-model" });
    const made = await createPlanFromInput({ id: w.workspaceId, timezone: w.timezone }, w.userId, planInput(w));
    expect(structured.call).toHaveBeenCalledTimes(1);
    const events = await db.usageEvent.findMany({ where: { workspaceId: w.workspaceId, eventType: "ai_generation" } });
    expect(events).toHaveLength(1);
    expect(JSON.parse(events[0]!.metadata)).toMatchObject({ kind: "plan_outline", provider: "anthropic" });
    await db.job.deleteMany({ where: { workspaceId: w.workspaceId } });
    expect(made.posts).toBe(7);
  });

  it("counts a draft the AI wrote even when the post changed before it was saved", async () => {
    const w = await workspace(0);
    const { ids } = await ideas(w, 1);
    await db.job.deleteMany({ where: { workspaceId: w.workspaceId } });
    structured.editDuring.add(ids[0]!);
    expect(await draftPlanPost(ids[0]!)).toBe("skipped: changed while drafting");
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: ids[0]! } })).caption).toBe("Written by hand meanwhile");
    expect(await aiUsed(w.workspaceId)).toBe(1);
  });
});

describe("fully automatic plans and AI credits", () => {
  const draftWithPlaceholder = async (w: Awaited<ReturnType<typeof workspace>>, planId: string) =>
    db.contentItem.create({
      data: { workspaceId: w.workspaceId, createdById: w.userId, socialAccountId: w.accountId, contentPlanId: planId, title: "Bouquets", hook: "Bouquets for every day.", caption: "Our bouquets are arranged by hand. Loved by [add customer name].", format: "post", status: "draft", scheduledAt: new Date(Date.now() + 3 * 86400_000) },
    });

  it("finishes a post without AI rather than using a generation a later draft needs", async () => {
    const w = await workspace(LIMIT - 2, "automatic");
    const { planId, ids } = await ideas(w, 2);
    const item = await draftWithPlaceholder(w, planId);
    expect(await automatePlanPost(item.id)).toBe("scheduled");
    // No fix or photo from the AI: the placeholder sentence is removed and the photo uses the post's words.
    expect(structured.call).not.toHaveBeenCalled();
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).caption).toBe("Our bouquets are arranged by hand.");
    expect(await aiUsed(w.workspaceId)).toBe(LIMIT - 2);

    // The plan's two drafts still have their generations.
    await runPlanDrafts({ budgetMs: 10_000 });
    for (const id of ids) expect((await db.contentItem.findUniqueOrThrow({ where: { id } })).status).not.toBe("idea");
    await db.job.deleteMany({ where: { workspaceId: w.workspaceId } });
  });

  it("counts every answered automatic fix, even one whose caption can't be used", async () => {
    const w = await workspace(0, "automatic");
    const plan = await db.contentPlan.create({ data: { workspaceId: w.workspaceId, createdById: w.userId, name: "P", startDate: "2026-12-01", days: 7, postsPerDay: 1, settings: toJson({ language: "English" }) } });
    const item = await draftWithPlaceholder(w, plan.id);
    structured.call.mockResolvedValueOnce({ data: { hook: "Bouquets for every day.", caption: "   ", cta: "" }, provider: "anthropic", model: "test-model" });
    await automatePlanPost(item.id);
    // The fix (answered, empty caption) and the photo (no answer): one generation.
    expect(structured.call).toHaveBeenCalledTimes(2);
    expect(await aiUsed(w.workspaceId)).toBe(1);
    await db.job.deleteMany({ where: { workspaceId: w.workspaceId } });
  });

  it("tells owners once, with the reason, when a plan's drafts stop on a used-up month", async () => {
    const w = await workspace(LIMIT, "automatic");
    const { planId, ids } = await ideas(w, 2);
    await runPlanDrafts({ budgetMs: 10_000 });
    for (const id of ids) {
      const item = await db.contentItem.findUniqueOrThrow({ where: { id } });
      expect(item.status).toBe("idea");
      expect(item.lastError).toMatch(/used all AI generations/);
    }
    const notes = await db.notification.findMany({ where: { workspaceId: w.workspaceId, userId: w.userId } });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ type: "automation", link: `/app/studio/plan/${planId}` });
    expect(notes[0]!.body).toMatch(/used all AI generations/);
  });
});
