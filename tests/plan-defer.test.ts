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
  // The drafting queue is shared across the test database: start from an empty one.
  await db.job.deleteMany({ where: { type: "generate_plan_post", status: { in: ["queued", "running"] } } });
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
});
