import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { parseJson, toJson } from "@/lib/json";
import { enqueue } from "@/lib/jobs/queue";
import { runDueJobs } from "@/lib/jobs/runner";
import { scheduleAt } from "@/lib/content-schedule";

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
  await db.subscription.create({ data: { workspaceId, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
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

const actor = () => ({ user: { id: userId, emailVerifiedAt: new Date() }, workspace: { id: workspaceId, requireApproval: false } });
const publishJobs = (contentId: string) => db.job.findMany({ where: { type: "publish_content", idempotencyKey: { startsWith: `publish:${contentId}:` } } });

async function queueFor(item: { id: string; scheduledAt: Date | null }) {
  const iso = item.scheduledAt!.toISOString();
  return enqueue("publish_content", `publish:${item.id}:${iso}`, { contentId: item.id, scheduledAt: iso }, { workspaceId });
}

/**
 * Runs `step` right after the next read of this post through `method`: someone else acting between
 * that read and the write that follows it. scheduleAt reads with findFirst, the job runner with findUnique.
 */
function afterNextRead(method: "findFirst" | "findUnique", contentId: string, step: () => Promise<unknown>) {
  const read = db.contentItem[method].bind(db.contentItem) as unknown as (args: { where?: { id?: unknown } }) => Promise<unknown>;
  let done = false;
  vi.spyOn(db.contentItem, method).mockImplementation((async (args: { where?: { id?: unknown } }) => {
    const row = await read(args);
    if (!done && args.where?.id === contentId) {
      done = true;
      await step();
    }
    return row;
  }) as never);
}

afterEach(() => vi.restoreAllMocks());

describe("publishing a post only once while it's being rescheduled", () => {
  it("Publish now can't pull a post back from the job that has started publishing it", async () => {
    const item = await scheduledPost(new Date(Date.now() + 3600_000));
    // The post's publish job takes it just after "Publish now" has read it.
    afterNextRead("findFirst", item.id, () => db.contentItem.updateMany({ where: { id: item.id, status: "scheduled" }, data: { status: "publishing" } }));
    await expect(scheduleAt(actor(), item.id, new Date())).rejects.toThrow("This post is being published right now.");

    const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe("publishing");
    expect(after.scheduledAt).toEqual(item.scheduledAt);
    expect(await publishJobs(item.id)).toHaveLength(0); // no second job for "now"
    // Once it's publishing, it can't be rescheduled at all.
    await expect(scheduleAt(actor(), item.id, new Date())).rejects.toThrow("This post is being published right now.");
  });

  it("doesn't schedule a post someone sent back to draft or cancelled after it was read", async () => {
    for (const change of [
      { status: "draft", approvedAt: null, approvedById: null }, // an edit in an approval workspace
      { status: "cancelled" },
    ]) {
      const item = await db.contentItem.create({
        data: { workspaceId, createdById: userId, socialAccountId: accountId, title: "Approved", caption: "Hello", format: "post", status: "approved", approvedAt: new Date(), approvedById: userId },
      });
      afterNextRead("findFirst", item.id, () => db.contentItem.update({ where: { id: item.id }, data: change }));
      await expect(scheduleAt(actor(), item.id, new Date())).rejects.toThrow("Someone else changed this post just now. Please try again.");
      const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
      expect(after.status).toBe(change.status);
      expect(after.scheduledAt).toBeNull();
      expect(await publishJobs(item.id)).toHaveLength(0);
      vi.restoreAllMocks();
    }
  });

  it("a job leaves a post that was rescheduled after it read it to the job for the new time", async () => {
    const item = await scheduledPost();
    const first = await queueFor(item);
    // "Publish now" is clicked just after the due job has read the post.
    afterNextRead("findUnique", item.id, () => scheduleAt(actor(), item.id, new Date()));
    const results = await runDueJobs(10, { types: ["publish_content"] });
    expect(results.find((r) => r.id === first.id)?.outcome).toBe("skipped: claimed elsewhere");

    await runDueJobs(10, { types: ["publish_content"] });
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id }, include: { publishAttempts: true } });
    expect(after.status).toBe("published");
    expect(after.publishAttempts).toHaveLength(1);
    expect(after.publishAttempts[0]!.scheduledFor).toEqual(after.scheduledAt);
    expect(after.publishAttempts[0]!.jobId).not.toBe(first.id);
  });
});

describe("reminders and rescheduling", () => {
  const progress = (contentId: string) => ({ contentId, fingerprint: "f1", startedAt: "2026-11-10T09:00:00.000Z", containerId: "17900000000000001" });

  it("rescheduling a post that got a reminder publishes it directly, without the manual-posting panel", async () => {
    const item = await scheduledPost();
    // A reminder went out for its earlier time, after an Instagram attempt saved its progress.
    await db.contentItem.update({
      where: { id: item.id },
      data: { publishMode: "reminder", platformPayload: toJson({ reminderSentAt: new Date().toISOString(), reason: "Stories are posted by hand.", instagram: progress(item.id) }) },
    });

    const when = new Date(Date.now() + 3600_000);
    await scheduleAt(actor(), item.id, when);
    let after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.publishMode).toBe("direct");
    // The reminder is gone; the publishing progress stays so a retry can't post twice.
    expect(parseJson(after.platformPayload, {})).toEqual({ instagram: progress(item.id) });

    await db.job.updateMany({ where: { idempotencyKey: `publish:${item.id}:${when.toISOString()}` }, data: { runAt: new Date(Date.now() - 1000) } });
    await runDueJobs(10, { types: ["publish_content"] });
    after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after).toMatchObject({ status: "published", publishMode: "direct" });
  });

  it("a post published directly is never shown as posted by hand", async () => {
    const item = await scheduledPost();
    // Left over from a reminder for an earlier time (e.g. rescheduled before reminders were cleared).
    await db.contentItem.update({ where: { id: item.id }, data: { publishMode: "reminder" } });
    await queueFor(item);
    await runDueJobs(10, { types: ["publish_content"] });
    expect(await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ status: "published", publishMode: "direct" });
  });

  it("sending a reminder keeps publishing progress saved by an earlier attempt", async () => {
    // Connected without the posting permission, so the post gets a reminder (nothing is sent).
    const account = await db.socialAccount.create({
      data: { workspaceId, platform: "instagram", platformAccountId: `ig-no-posting-${Date.now()}`, username: "crumb", displayName: "Crumb", isDemo: false, connectionStatus: "connected", grantedScopes: toJson(["instagram_basic"]) },
    });
    const item = await db.contentItem.create({
      data: { workspaceId, createdById: userId, socialAccountId: account.id, caption: "Hello", format: "story", status: "scheduled", scheduledAt: new Date(Date.now() - 1000) },
    });
    await db.contentItem.update({ where: { id: item.id }, data: { platformPayload: toJson({ instagram: progress(item.id) }) } });
    await queueFor(item);
    await runDueJobs(10, { types: ["publish_content"] });

    const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after).toMatchObject({ status: "scheduled", publishMode: "reminder" });
    expect(parseJson(after.platformPayload, {})).toEqual({ instagram: progress(item.id), reminderSentAt: expect.any(String), reason: expect.any(String) });
  });
});
