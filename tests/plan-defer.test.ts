import { beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { toJson } from "@/lib/json";
import { enqueue } from "@/lib/jobs/queue";
import { runPlanDrafts } from "@/lib/jobs/runner";

// The AI provider is rate limiting every request in this file.
vi.mock("@/lib/ai/generate", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/ai/generate")>();
  return { ...real, generateContent: vi.fn(async () => { throw new real.AiBusyError("The AI service is busy. Please try again in a minute."); }) };
});

let workspaceId: string;
let userId: string;
let accountId: string;

beforeAll(async () => {
  // The drafting queue (drafts and automatic finishes) is shared across the test database: start from an empty one.
  await db.job.deleteMany({ where: { type: { in: ["generate_plan_post", "automate_plan_post"] }, status: { in: ["queued", "running"] } } });
  const user = await db.user.create({ data: { email: `defer${Date.now()}@example.test`, name: "Planner", passwordHash: "x", emailVerifiedAt: new Date() } });
  userId = user.id;
  const ws = await db.workspace.create({ data: { name: "Defer WS", ownerUserId: user.id } });
  workspaceId = ws.id;
  await db.subscription.create({ data: { workspaceId, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
  const acc = await db.socialAccount.create({ data: { workspaceId, platform: "linkedin", platformAccountId: `demo-defer-${Date.now()}`, username: "demo", displayName: "Demo", isDemo: true } });
  accountId = acc.id;
});

describe("rate-limited plan drafts", () => {
  it("wait their turn without using up attempts, and stop the run", async () => {
    const plan = await db.contentPlan.create({ data: { workspaceId, createdById: userId, name: "Busy plan", startDate: "2026-11-09", days: 7, postsPerDay: 1, settings: toJson({ outline: [] }) } });
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      const item = await db.contentItem.create({ data: { workspaceId, createdById: userId, socialAccountId: accountId, contentPlanId: plan.id, title: `Busy ${i}`, status: "idea", scheduledAt: new Date(Date.now() + 86400_000) } });
      ids.push(item.id);
      await enqueue("generate_plan_post", `plan-draft:${item.id}`, { contentId: item.id }, { workspaceId, maxAttempts: 3 });
    }
    const results = await runPlanDrafts({ budgetMs: 10_000, concurrency: 2 });
    // The first batch hit the limit, so the run stopped instead of trying the other two.
    expect(results).toHaveLength(2);
    expect(results.every((r) => r.outcome === "deferred")).toBe(true);

    const jobs = await db.job.findMany({ where: { idempotencyKey: { in: ids.map((id) => `plan-draft:${id}`) } } });
    for (const job of jobs) {
      expect(job.status).toBe("queued");
      expect(job.attempts).toBe(0);
    }
    const deferred = jobs.filter((j) => j.runAt.getTime() > Date.now());
    expect(deferred).toHaveLength(2);

    const items = await db.contentItem.findMany({ where: { id: { in: ids } } });
    expect(items.every((i) => i.status === "idea")).toBe(true);
    expect(items.filter((i) => i.lastError?.endsWith("Retrying automatically."))).toHaveLength(2);
  });

  it("wait their turn even when queued days ago (say, before an outage), for up to a day from their first wait", async () => {
    const plan = await db.contentPlan.create({ data: { workspaceId, createdById: userId, name: "Old plan", startDate: "2026-11-09", days: 7, postsPerDay: 1, settings: toJson({ outline: [] }) } });
    const item = await db.contentItem.create({ data: { workspaceId, createdById: userId, socialAccountId: accountId, contentPlanId: plan.id, title: "Old", status: "idea", scheduledAt: new Date(Date.now() + 86400_000) } });
    const job = await enqueue("generate_plan_post", `plan-draft:${item.id}`, { contentId: item.id }, { workspaceId, maxAttempts: 3 });
    await db.job.update({ where: { id: job.id }, data: { createdAt: new Date(Date.now() - 2 * 86400_000), runAt: new Date(Date.now() - 60_000) } });
    // Only this draft is due.
    await db.job.updateMany({ where: { type: "generate_plan_post", status: "queued", id: { not: job.id } }, data: { runAt: new Date(Date.now() + 86400_000) } });

    let results = await runPlanDrafts({ budgetMs: 10_000, concurrency: 1 });
    expect(results.find((r) => r.id === job.id)?.outcome).toBe("deferred");
    let after = await db.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(after).toMatchObject({ status: "queued", attempts: 0 });
    const payload = JSON.parse(after.payload) as { contentId: string; deferredSince?: string };
    expect(payload.contentId).toBe(item.id);
    expect(Date.now() - new Date(payload.deferredSince!).getTime()).toBeLessThan(60_000);

    // Waiting again keeps the first-wait time, so the limit can't be pushed back forever.
    await db.job.update({ where: { id: job.id }, data: { runAt: new Date(Date.now() - 1000) } });
    results = await runPlanDrafts({ budgetMs: 10_000, concurrency: 1 });
    expect(results.find((r) => r.id === job.id)?.outcome).toBe("deferred");
    after = await db.job.findUniqueOrThrow({ where: { id: job.id } });
    expect((JSON.parse(after.payload) as { deferredSince?: string }).deferredSince).toBe(payload.deferredSince);

    // A run held up for hours (the database was down) restarts the wait: the outage doesn't count.
    await db.job.update({ where: { id: job.id }, data: { runAt: new Date(Date.now() - 3 * 3600_000), payload: toJson({ contentId: item.id, deferredSince: new Date(Date.now() - 30 * 3600_000).toISOString() }) } });
    results = await runPlanDrafts({ budgetMs: 10_000, concurrency: 1 });
    expect(results.find((r) => r.id === job.id)?.outcome).toBe("deferred");
    after = await db.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(after.attempts).toBe(0);
    expect(Date.now() - new Date((JSON.parse(after.payload) as { deferredSince: string }).deferredSince).getTime()).toBeLessThan(60_000);

    // A day after its first wait it stops waiting and uses an attempt, so it can't wait forever.
    await db.job.update({ where: { id: job.id }, data: { runAt: new Date(Date.now() - 1000), payload: toJson({ contentId: item.id, deferredSince: new Date(Date.now() - 25 * 3600_000).toISOString() }) } });
    results = await runPlanDrafts({ budgetMs: 10_000, concurrency: 1 });
    expect(results.find((r) => r.id === job.id)?.outcome).toBe("retrying");
    after = await db.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(after.attempts).toBe(1);
    await db.job.delete({ where: { id: job.id } });
  });
});
