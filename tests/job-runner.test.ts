import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { claimDueJobs, enqueue, startJob } from "@/lib/jobs/queue";
import { runDueJobs, runPlanDrafts } from "@/lib/jobs/runner";

/**
 * The job runner within a request's time limit. /api/jobs/run may run for 60 seconds, and a run that
 * is cut off (stopped or timed out mid-job) never reaches the code that records a failure.
 * Webhook deliveries stand in for any job: each takes as long as the test says, on a fake clock.
 */
const delivery = vi.hoisted(() => ({ ms: 0, onRun: null as null | (() => Promise<void>) }));
vi.mock("@/lib/webhooks-send", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/webhooks-send")>()),
  deliverWebhook: async () => {
    await delivery.onRun?.();
    if (delivery.ms) vi.setSystemTime(Date.now() + delivery.ms);
    return "delivered";
  },
}));

let workspaceId: string;
let userId: string;
let accountId: string;

beforeAll(async () => {
  const user = await db.user.create({ data: { email: `runner${Date.now()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
  userId = user.id;
  const ws = await db.workspace.create({ data: { name: "Runner Bakery", ownerUserId: user.id } });
  workspaceId = ws.id;
  await db.workspaceMember.create({ data: { workspaceId, userId, role: "owner" } });
  const account = await db.socialAccount.create({ data: { workspaceId, platform: "linkedin", platformAccountId: `demo-runner-${Date.now()}`, username: "demo", displayName: "Demo", isDemo: true } });
  accountId = account.id;
});

// The webhook queue is shared across the test database: each test starts from an empty one.
const clearWebhookQueue = () => db.job.deleteMany({ where: { type: "deliver_webhook", status: { in: ["queued", "running"] } } });
beforeEach(clearWebhookQueue);
afterAll(clearWebhookQueue);
afterEach(() => {
  vi.useRealTimers();
  delivery.ms = 0;
  delivery.onRun = null;
});

let n = 0;
/** Due webhook jobs, oldest first. */
async function webhookJobs(count: number) {
  const jobs = [];
  for (let i = 0; i < count; i++) {
    n++;
    jobs.push(await enqueue("deliver_webhook", `test-delivery:${Date.now()}:${n}`, { deliveryId: `delivery-${n}` }, { runAt: new Date(Date.now() - 60_000 + i * 10) }));
  }
  return jobs;
}

const job = (id: string) => db.job.findUniqueOrThrow({ where: { id } });

describe("time budget", () => {
  it("starts no job once its budget is used, and hands back the claimed jobs it didn't start", async () => {
    const jobs = await webhookJobs(8);
    vi.useFakeTimers({ toFake: ["Date"] });
    delivery.ms = 10_000;
    const results = await runDueJobs(25, { types: ["deliver_webhook"] }, { budgetMs: 35_000 });

    // Started at 0, 10, 20 and 30 seconds. The next would start at 40, past the 35-second budget.
    expect(results.map((r) => r.outcome)).toEqual(["delivered", "delivered", "delivered", "delivered"]);
    const rows = await db.job.findMany({ where: { id: { in: jobs.map((j) => j.id) } }, orderBy: { runAt: "asc" } });
    expect(rows.map((r) => r.status)).toEqual(["succeeded", "succeeded", "succeeded", "succeeded", "queued", "queued", "queued", "queued"]);
    // The fifth was claimed along with the first four but never started: it's queued again with all
    // its attempts, instead of sitting locked for ten minutes.
    expect(rows.slice(4).map((r) => [r.attempts, r.lockedAt, r.lockedBy])).toEqual(Array(4).fill([0, null, null]));
  });

  it("claims a few jobs at a time, so few are held up when a request is stopped", async () => {
    await webhookJobs(8);
    const running: number[] = [];
    delivery.onRun = async () => {
      running.push(await db.job.count({ where: { type: "deliver_webhook", status: "running" } }));
    };
    const results = await runDueJobs(25, { types: ["deliver_webhook"] });
    expect(results).toHaveLength(8);
    expect(Math.max(...running)).toBe(5);
  });

  it("still stops at its limit", async () => {
    await webhookJobs(8);
    const results = await runDueJobs(3, { types: ["deliver_webhook"] });
    expect(results).toHaveLength(3);
    expect(await db.job.count({ where: { type: "deliver_webhook", status: "queued" } })).toBe(5);
  });

  it("starts publish jobs only early in a run, so a publish isn't stopped halfway at the run's limit", async () => {
    // Publish jobs left by other test files would be claimed first; this test only looks at its own.
    await db.job.deleteMany({ where: { type: "publish_content", status: { in: ["queued", "running"] } } });
    const [first, second] = await webhookJobs(2);
    const when = new Date(Date.now() - 30_000);
    const item = await db.contentItem.create({
      data: { workspaceId, createdById: userId, socialAccountId: accountId, title: "Late post", caption: "Fresh bread at noon", format: "post", status: "scheduled", scheduledAt: when },
    });
    const publish = await enqueue("publish_content", `publish:${item.id}:${when.toISOString()}`, { contentId: item.id, scheduledAt: when.toISOString() }, { workspaceId });

    vi.useFakeTimers({ toFake: ["Date"] });
    delivery.ms = 10_000;
    // The two older webhook jobs take 20 seconds, so the publish job's turn comes after the 12-second window.
    const results = await runDueJobs(25, { types: ["deliver_webhook", "publish_content"] }, { budgetMs: 35_000, publishWindowMs: 12_000 });
    expect(results.map((r) => r.id)).toEqual([first!.id, second!.id]);
    // Handed back unchanged, with all its attempts, and the post is still waiting.
    expect(await job(publish.id)).toMatchObject({ status: "queued", attempts: 0, lockedAt: null, lockedBy: null });
    expect(await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ status: "scheduled" });

    // The next run takes it first and publishes it (a demo account: simulated).
    delivery.ms = 0;
    const next = await runDueJobs(25, { types: ["deliver_webhook", "publish_content"] }, { budgetMs: 35_000, publishWindowMs: 12_000 });
    expect(next.find((r) => r.id === publish.id)?.outcome).toBe("simulated");
    expect(await job(publish.id)).toMatchObject({ status: "succeeded", attempts: 1 });
    expect(await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ status: "published" });
  });

  it("with only publish jobs asked for, stops claiming once the publish window is over", async () => {
    await db.job.deleteMany({ where: { type: "publish_content", status: { in: ["queued", "running"] } } });
    const results = await runDueJobs(25, { types: ["publish_content"] }, { publishWindowMs: 0 });
    expect(results).toEqual([]);
  });
});

describe("attempts", () => {
  it("a job claimed by a run that was stopped before starting it keeps its attempts", async () => {
    const [queued] = await webhookJobs(1);
    await claimDueJobs("worker-gone", 5, { types: ["deliver_webhook"] });
    // That run was stopped while busy with an earlier job, so it never started this one.
    expect(await job(queued!.id)).toMatchObject({ status: "running", attempts: 0 });

    // Once its lock has expired, the next run takes it back and runs it.
    await db.job.update({ where: { id: queued!.id }, data: { lockedAt: new Date(Date.now() - 11 * 60_000) } });
    const results = await runDueJobs(5, { types: ["deliver_webhook"] });
    expect(results.find((r) => r.id === queued!.id)?.outcome).toBe("delivered");
    expect(await job(queued!.id)).toMatchObject({ status: "succeeded", attempts: 1 });
  });

  it("a worker whose job was taken over by another doesn't start it", async () => {
    const [queued] = await webhookJobs(1);
    await claimDueJobs("worker-a", 5, { types: ["deliver_webhook"] });
    // worker-a's lock expired and worker-b took the job over.
    await db.job.update({ where: { id: queued!.id }, data: { lockedBy: "worker-b" } });
    expect(await startJob(queued!.id, "worker-a")).toBe(false);
    expect(await startJob(queued!.id, "worker-b")).toBe(true);
    expect(await job(queued!.id)).toMatchObject({ attempts: 1, lockedBy: "worker-b" });
  });
});

describe("runs that keep getting cut off", () => {
  /** A post its publish job had started on (twenty minutes ago). */
  async function publishingPost() {
    const when = new Date(Date.now() - 20 * 60_000);
    const item = await db.contentItem.create({
      data: { workspaceId, createdById: userId, socialAccountId: accountId, title: "Album", caption: "Twenty photos from the bake sale", format: "post", status: "publishing", scheduledAt: when },
    });
    const iso = when.toISOString();
    const queued = await enqueue("publish_content", `publish:${item.id}:${iso}`, { contentId: item.id, scheduledAt: iso }, { workspaceId });
    return { item, jobId: queued.id };
  }

  /** The job's last run was cut off after `attempts` attempts: still "running", its lock long expired. */
  async function cutOff(jobId: string, attempts: number) {
    await db.job.update({ where: { id: jobId }, data: { status: "running", attempts, lockedAt: new Date(Date.now() - 11 * 60_000), lockedBy: "worker-gone" } });
  }

  const post = (id: string) => db.contentItem.findUniqueOrThrow({ where: { id }, include: { publishAttempts: true, activities: true } });

  it("a job cut off on its last attempt stops, and its post fails with an explanation", async () => {
    const { item, jobId } = await publishingPost();
    await cutOff(jobId, 5);
    const results = await runDueJobs(10, { types: ["publish_content"] });

    expect(results.find((r) => r.id === jobId)).toBeUndefined(); // not run a sixth time
    expect(await job(jobId)).toMatchObject({ status: "dead", lockedAt: null, lockedBy: null, lastError: "Gave up after 5 attempts: the run kept getting cut off before it finished (timed out or stopped)." });
    const after = await post(item.id);
    const reason = "Publishing kept getting cut off before it could finish, so RF Media stopped trying. Check LinkedIn first: if the post isn't there, retry.";
    expect(after).toMatchObject({ status: "failed", lastError: reason });
    expect(after.publishAttempts).toMatchObject([{ status: "failed", jobId, error: reason, retryAt: null }]);
    expect(after.activities.filter((a) => a.action === "failed").map((a) => a.note)).toEqual([reason]);
    expect(await db.notification.findFirst({ where: { workspaceId, userId, type: "publish_failed" }, orderBy: { createdAt: "desc" } })).toMatchObject({ title: "A post failed to publish", body: reason });
  });

  it("a cut-off job with attempts left is queued again, keeping the attempts it used", async () => {
    const { item, jobId } = await publishingPost();
    await cutOff(jobId, 2);
    // A run with other work takes it back without running it.
    await runDueJobs(10, { types: ["deliver_webhook"] });
    expect(await job(jobId)).toMatchObject({ status: "queued", attempts: 2, lockedAt: null, lockedBy: null });
    expect((await post(item.id)).status).toBe("publishing");

    // The next publishing run finishes it.
    await runDueJobs(10, { types: ["publish_content"] });
    expect(await job(jobId)).toMatchObject({ status: "succeeded", attempts: 3 });
    expect((await post(item.id)).status).toBe("published");
  });

  it("doesn't fail a post that was rescheduled since", async () => {
    const { item, jobId } = await publishingPost();
    await cutOff(jobId, 5);
    const later = new Date(Date.now() + 3600_000);
    await db.contentItem.update({ where: { id: item.id }, data: { status: "scheduled", scheduledAt: later } });
    await runDueJobs(10, { types: ["deliver_webhook"] });

    expect((await job(jobId)).status).toBe("dead");
    const after = await post(item.id);
    expect(after).toMatchObject({ status: "scheduled", scheduledAt: later, lastError: null });
    expect(after.publishAttempts).toHaveLength(0);
  });

  it("is given up on once when several runs find it at the same time", async () => {
    const { item, jobId } = await publishingPost();
    await cutOff(jobId, 5);
    const notified = () => db.notification.count({ where: { workspaceId, userId, type: "publish_failed" } });
    const before = await notified();
    await Promise.all([
      runDueJobs(10, { types: ["deliver_webhook"] }),
      runDueJobs(10, { types: ["deliver_webhook"] }),
      runPlanDrafts({ budgetMs: 0 }),
    ]);
    const after = await post(item.id);
    expect(after.status).toBe("failed");
    expect(after.publishAttempts).toHaveLength(1);
    expect(after.activities.filter((a) => a.action === "failed")).toHaveLength(1);
    expect((await notified()) - before).toBe(1);
  });

  it("a plan draft that keeps getting cut off stops, with the reason on the post", async () => {
    const idea = await db.contentItem.create({ data: { workspaceId, createdById: userId, socialAccountId: accountId, title: "Bake sale idea", status: "idea" } });
    const queued = await enqueue("generate_plan_post", `plan-draft:${idea.id}`, { contentId: idea.id }, { workspaceId, maxAttempts: 3 });
    await cutOff(queued.id, 3);
    // Drafting runs find it too, even with no time left to draft.
    await runPlanDrafts({ budgetMs: 0 });
    expect((await job(queued.id)).status).toBe("dead");
    expect(await db.contentItem.findUniqueOrThrow({ where: { id: idea.id } })).toMatchObject({
      status: "idea",
      lastError: "Writing this draft kept getting cut off before it finished, so RF Media stopped trying.",
    });
  });
});
