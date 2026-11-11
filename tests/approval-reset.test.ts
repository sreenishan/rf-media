import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { runDueJobs } from "@/lib/jobs/runner";
import {
  approveContent, markPublished, restoreVersion, retryPublish, saveContent, scheduleContent, submitForReview, unscheduleContent,
} from "@/app/app/content/actions";

/**
 * An approval covers the content that was approved. In a workspace that requires approval, saving an
 * edit or restoring a version sends an approved, scheduled or failed post back to draft, so its
 * queued publish job skips it and Retry needs a new approval. The studio's actions run here as the
 * signed-in owner (no session or Next.js cache in tests); posts go to a demo account, so publishing
 * is simulated.
 */
const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("@/lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace")>()),
  authorize: async () => session.ctx,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

let workspaceId: string;
let userId: string;
let accountId: string;

beforeAll(async () => {
  const user = await db.user.create({ data: { email: `approvals${Date.now()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
  userId = user.id;
  const ws = await db.workspace.create({ data: { name: "Approval Bakery", ownerUserId: user.id, requireApproval: true } });
  workspaceId = ws.id;
  await db.workspaceMember.create({ data: { workspaceId, userId, role: "owner" } });
  await db.subscription.create({ data: { workspaceId, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
  const account = await db.socialAccount.create({ data: { workspaceId, platform: "linkedin", platformAccountId: `demo-approvals-${Date.now()}`, username: "demo", displayName: "Demo", isDemo: true } });
  accountId = account.id;
  session.ctx = { user, workspace: ws, role: "owner", memberships: [], can: () => true };
});

afterEach(() => vi.restoreAllMocks());

/** Saves the post as the studio does; returns its id. */
async function save(caption: string, id?: string) {
  const res = await saveContent({ id, socialAccountId: accountId, title: "Weekend offer", caption });
  if (!res.ok) throw new Error(res.error);
  return { id: (res.data as { id: string }).id, message: res.message };
}

/** Submitted and approved through the approval workflow. */
async function approve(id: string) {
  expect(await submitForReview({ id })).toMatchObject({ ok: true });
  expect(await approveContent({ id })).toMatchObject({ ok: true });
}

const post = (id: string) => db.contentItem.findUniqueOrThrow({ where: { id } });
const jobFor = (id: string) => db.job.findFirstOrThrow({ where: { type: "publish_content", idempotencyKey: { startsWith: `publish:${id}:` } } });

/** The clock reaches the post's time: make its publish job due. */
async function makeDue(id: string) {
  await db.job.updateMany({ where: { type: "publish_content", idempotencyKey: { startsWith: `publish:${id}:` }, status: "queued" }, data: { runAt: new Date(Date.now() - 1000) } });
}

/**
 * Runs `step` right after the next read of this post: someone else acting between the action's
 * read and the write that follows it. The actions read posts with findFirst.
 */
function afterNextRead(id: string, step: () => Promise<unknown>) {
  const read = db.contentItem.findFirst.bind(db.contentItem) as unknown as (args: { where?: { id?: unknown } }) => Promise<unknown>;
  let done = false;
  vi.spyOn(db.contentItem, "findFirst").mockImplementation((async (args: { where?: { id?: unknown } }) => {
    const row = await read(args);
    if (!done && args.where?.id === id) {
      done = true;
      await step();
    }
    return row;
  }) as never);
}

describe("approval reset", () => {
  it("restoring an older version of a scheduled post sends it back for approval, and its publish job skips it", async () => {
    // Version 1 is the text the approver turned down; version 2 is the one they approved.
    const { id } = await save("50% off everything, best bread in the country!");
    await save("Fresh loaves every morning this weekend.", id);
    await approve(id);
    const when = new Date(Date.now() + 3600_000);
    expect(await scheduleContent({ id, scheduledAt: when })).toMatchObject({ ok: true });

    const restored = await restoreVersion({ id, versionNumber: 1 });
    expect(restored).toMatchObject({ ok: true, message: "Restored version 1. Because this workspace requires approval, the post went back to draft." });
    expect(await post(id)).toMatchObject({ status: "draft", approvedAt: null, approvedById: null, caption: "50% off everything, best bread in the country!" });

    // At the scheduled time nothing goes out.
    await makeDue(id);
    const job = await jobFor(id);
    const results = await runDueJobs(20, { types: ["publish_content"] });
    expect(results.find((r) => r.id === job.id)?.outcome).toBe("skipped: status draft");
    expect(await db.publishAttempt.count({ where: { contentItemId: id } })).toBe(0);
    // And it can't be scheduled again until someone approves it.
    expect(await scheduleContent({ id, scheduledAt: when })).toMatchObject({ ok: false, error: expect.stringMatching(/requires approval/) });
  });

  it("restoring a version of a post that isn't approved yet leaves its status alone", async () => {
    const { id } = await save("First try.");
    await save("Second try.", id);
    expect(await restoreVersion({ id, versionNumber: 1 })).toMatchObject({ ok: true, message: "Restored version 1." });
    expect(await post(id)).toMatchObject({ status: "draft", caption: "First try." });
  });

  it("editing a failed post needs a new approval before Retry sends it", async () => {
    const { id } = await save("Fresh loaves every morning this weekend.");
    await approve(id);
    // It was scheduled and failed, say because the platform refused it.
    await db.contentItem.update({ where: { id }, data: { status: "failed", lastError: "LinkedIn refused the post." } });

    // The studio's Retry saves the edit first, then retries.
    const edited = await save("Fresh loaves every morning, and 50% off everything!", id);
    expect(edited.message).toBe("Saved. Because this workspace requires approval, the post went back to draft.");
    expect(await post(id)).toMatchObject({ status: "draft", approvedAt: null, approvedById: null });
    expect(await retryPublish({ id })).toMatchObject({ ok: false, error: expect.stringMatching(/needs approval again/) });
    expect(await db.publishAttempt.count({ where: { contentItemId: id } })).toBe(0);
  });

  it("retrying a failed post that wasn't edited keeps its approval", async () => {
    const { id } = await save("Retry me as approved.");
    await approve(id);
    await db.contentItem.update({ where: { id }, data: { status: "failed", lastError: "LinkedIn was down." } });

    expect(await retryPublish({ id })).toMatchObject({ ok: true });
    await runDueJobs(20, { types: ["publish_content"] });
    expect(await post(id)).toMatchObject({ status: "published", approvedById: userId });
  });

  it("an edit can't land on a post that an approver approved in the meantime", async () => {
    const { id } = await save("The text the approver reads.");
    expect(await submitForReview({ id })).toMatchObject({ ok: true });

    // The approver approves just after the author's save has read the post (still "in review").
    afterNextRead(id, () => db.contentItem.update({ where: { id }, data: { status: "approved", approvedAt: new Date(), approvedById: userId } }));
    const res = await saveContent({ id, socialAccountId: accountId, title: "Weekend offer", caption: "Text the approver never saw." });
    expect(res).toMatchObject({ ok: false, error: "Someone else changed this post just now. Please try again." });
    expect(await post(id)).toMatchObject({ status: "approved", caption: "The text the approver reads." });

    // Saving again applies the approval rule to the post as it is now.
    expect((await save("Text the approver never saw.", id)).message).toMatch(/went back to draft/);
    expect(await post(id)).toMatchObject({ status: "draft", approvedAt: null, caption: "Text the approver never saw." });
  });
});

describe("actions on a post a publish job has just picked up", () => {
  async function scheduled(caption: string) {
    const { id } = await save(caption);
    await approve(id);
    expect(await scheduleContent({ id, scheduledAt: new Date(Date.now() + 3600_000) })).toMatchObject({ ok: true });
    return id;
  }
  const jobTakesIt = (id: string) => () => db.contentItem.updateMany({ where: { id, status: "scheduled" }, data: { status: "publishing" } });

  it("marking it published by hand is refused, so it isn't posted twice", async () => {
    const id = await scheduled("Mark me by hand.");
    afterNextRead(id, jobTakesIt(id));
    expect(await markPublished({ id, url: "" })).toMatchObject({ ok: false, error: "This post is being published right now." });
    expect(await post(id)).toMatchObject({ status: "publishing", publishMode: "direct" });
  });

  it("editing, restoring and unscheduling it are refused too", async () => {
    const id = await scheduled("Leave me be.");
    const attempts: [string, () => Promise<{ ok: boolean }>][] = [
      ["edit", () => saveContent({ id, socialAccountId: accountId, title: "Weekend offer", caption: "Too late." })],
      ["restore", () => restoreVersion({ id, versionNumber: 1 })],
      ["unschedule", () => unscheduleContent({ id })],
    ];
    for (const [what, action] of attempts) {
      afterNextRead(id, jobTakesIt(id));
      expect(await action(), what).toMatchObject({ ok: false, error: "This post is being published right now." });
      expect(await post(id), what).toMatchObject({ status: "publishing", approvedById: userId, caption: "Leave me be." });
      // Back to how it was for the next action.
      vi.restoreAllMocks();
      await db.contentItem.update({ where: { id }, data: { status: "scheduled" } });
    }
  });
});
