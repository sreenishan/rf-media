import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { enqueue } from "@/lib/jobs/queue";
import { runDueJobs } from "@/lib/jobs/runner";

/**
 * Integration tests against a real (SQLite) database: the publishing pipeline must never
 * publish twice, must skip stale jobs, and must honour tenant boundaries.
 */
let workspaceId: string;
let userId: string;
let accountId: string;

async function scheduledPost(when = new Date(Date.now() - 1000)) {
  const item = await db.contentItem.create({
    data: { workspaceId, createdById: userId, socialAccountId: accountId, title: "Test", caption: "Hello", format: "post", status: "scheduled", scheduledAt: when },
  });
  return item;
}

beforeAll(async () => {
  const user = await db.user.create({ data: { email: `t${Date.now()}@example.test`, name: "Tester", passwordHash: "x", emailVerifiedAt: new Date() } });
  userId = user.id;
  const ws = await db.workspace.create({ data: { name: "Test WS", ownerUserId: user.id } });
  workspaceId = ws.id;
  await db.workspaceMember.create({ data: { workspaceId, userId, role: "owner" } });
  const acc = await db.socialAccount.create({
    data: { workspaceId, platform: "linkedin", platformAccountId: "demo-linkedin", username: "demo", displayName: "Demo", isDemo: true },
  });
  accountId = acc.id;
});

describe("publishing queue", () => {
  it("publishes exactly once even when the same job is enqueued and run concurrently", async () => {
    const item = await scheduledPost();
    const key = `publish:${item.id}:${item.scheduledAt!.toISOString()}`;
    const payload = { contentId: item.id, scheduledAt: item.scheduledAt!.toISOString() };
    await enqueue("publish_content", key, payload);
    await enqueue("publish_content", key, payload); // duplicate enqueue is a no-op
    expect(await db.job.count({ where: { idempotencyKey: key } })).toBe(1);

    await Promise.all([runDueJobs(), runDueJobs(), runDueJobs()]);
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe("published");
    expect(after.platformPostId).toMatch(/^demo_/);
    const attempts = await db.publishAttempt.findMany({ where: { contentItemId: item.id, status: "succeeded" } });
    expect(attempts).toHaveLength(1);

    // Re-arming the job after success does not publish again.
    await enqueue("publish_content", key, payload, { rearm: true });
    await runDueJobs();
    expect(await db.publishAttempt.count({ where: { contentItemId: item.id } })).toBe(1);
  });

  it("skips stale jobs after a reschedule", async () => {
    const item = await scheduledPost();
    const oldIso = item.scheduledAt!.toISOString();
    await enqueue("publish_content", `publish:${item.id}:${oldIso}`, { contentId: item.id, scheduledAt: oldIso });
    const later = new Date(Date.now() + 3600_000);
    await db.contentItem.update({ where: { id: item.id }, data: { scheduledAt: later } });
    const results = await runDueJobs();
    expect(results.find((r) => r.type === "publish_content")?.outcome).toBe("skipped: rescheduled");
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe("scheduled");
  });

  it("marks posts failed with an explanation when the account is disconnected", async () => {
    const acc = await db.socialAccount.create({ data: { workspaceId, platform: "facebook", platformAccountId: "gone", username: "gone", displayName: "Gone", connectionStatus: "expired" } });
    const item = await db.contentItem.create({
      data: { workspaceId, createdById: userId, socialAccountId: acc.id, caption: "x", format: "post", status: "scheduled", scheduledAt: new Date(Date.now() - 1000) },
    });
    await enqueue("publish_content", `publish:${item.id}:${item.scheduledAt!.toISOString()}`, { contentId: item.id, scheduledAt: item.scheduledAt!.toISOString() });
    await runDueJobs();
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe("failed");
    expect(after.lastError).toMatch(/reconnect/i);
    expect(await db.notification.count({ where: { workspaceId, type: "publish_failed" } })).toBeGreaterThan(0);
  });
});
