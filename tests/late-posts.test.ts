import { beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { toJson } from "@/lib/json";
import { enqueue } from "@/lib/jobs/queue";
import { ownJobs, runDueJobs } from "@/lib/jobs/runner";
import { scheduleAt } from "@/lib/content-schedule";
import { isTooLate, LATE_PUBLISH_LIMIT_MS, missedNotice, ranFarTooLate } from "@/lib/late-posts";
import { handleLatePost } from "@/lib/late-posts-run";
import { attemptOutcome, minutesLate } from "@/lib/publish-log";
import { formatWithZone } from "@/lib/time";

// The slot finder, with a way to hand out one chosen slot (to stage two runs picking the same one).
const slot = vi.hoisted(() => ({ forced: null as Date | null }));
vi.mock("@/lib/plan-automation", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/plan-automation")>();
  return {
    ...real,
    nextFreeTime: async (...args: Parameters<typeof real.nextFreeTime>) => {
      const forced = slot.forced;
      slot.forced = null;
      return forced ?? real.nextFreeTime(...args);
    },
  };
});

const HOUR = 3600_000;
const DAY = 24 * HOUR;

describe("late posts (pure)", () => {
  it("is too late only past the limit", () => {
    const now = new Date("2026-11-23T10:00:00Z");
    expect(isTooLate(new Date(now.getTime() - LATE_PUBLISH_LIMIT_MS), now)).toBe(false);
    expect(isTooLate(new Date(now.getTime() - LATE_PUBLISH_LIMIT_MS - 1000), now)).toBe(true);
    expect(isTooLate(new Date(now.getTime() - 30 * 60_000), now)).toBe(false);
    expect(ranFarTooLate(new Date(now.getTime() - 15 * 60_000), now)).toBe(false);
    expect(ranFarTooLate(new Date(now.getTime() - 3 * HOUR), now)).toBe(true);
  });

  it("puts the counts first in the notice, without guessing why posts were skipped", () => {
    expect(missedNotice({ moved: 0, held: 1, skipped: 0 })).toEqual({
      title: "1 post missed its time",
      body: "1 back in Approved: pick a new time. RF Media couldn't publish it within 2 hours of the planned time, so nothing went out late.",
    });
    const many = missedNotice({ moved: 3, held: 2, skipped: 1 });
    expect(many.title).toBe("6 posts missed their time");
    expect(many.body).toBe(
      "3 moved to a new time automatically. 2 back in Approved: pick a new time. 1 skipped: couldn't be moved to a new time (the publishing log says why). RF Media couldn't publish them within 2 hours of the planned time, so nothing went out late.",
    );
  });

  it("labels missed attempts in the publishing log, without calling them late runs", () => {
    const row = (action: string) => ({ status: "missed", response: toJson({ action }), error: null, retryAt: null, scheduledFor: new Date(Date.now() - DAY), createdAt: new Date() });
    expect(attemptOutcome(row("moved"))).toEqual({ label: "Missed its time · moved to a new time", tone: "warning" });
    expect(attemptOutcome(row("held"))).toEqual({ label: "Missed its time · back in Approved", tone: "warning" });
    expect(attemptOutcome(row("skipped"))).toEqual({ label: "Missed its time · skipped", tone: "warning" });
    expect(minutesLate(row("held"))).toBeNull();
    expect(minutesLate({ ...row("held"), status: "succeeded" })).toBe(24 * 60);
  });
});

describe("the job runner never posts late", () => {
  let ownerId: string;
  let editorId: string;
  let approvalWs: string;
  let approvalAccount: string;
  let autoWs: string;
  let autoAccount: string;
  let autoPlan: string;

  beforeAll(async () => {
    const owner = await db.user.create({ data: { email: `late${Date.now()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
    const editor = await db.user.create({ data: { email: `late-ed${Date.now()}@example.test`, name: "Editor", passwordHash: "x", emailVerifiedAt: new Date() } });
    ownerId = owner.id;
    editorId = editor.id;
    approvalWs = (await db.workspace.create({ data: { name: "Late approval WS", ownerUserId: owner.id } })).id;
    autoWs = (await db.workspace.create({ data: { name: "Late automatic WS", ownerUserId: owner.id, automationMode: "automatic", automaticConsentAt: new Date(), automaticConsentById: owner.id } })).id;
    for (const workspaceId of [approvalWs, autoWs]) await db.workspaceMember.create({ data: { workspaceId, userId: owner.id, role: "owner" } });
    await db.workspaceMember.create({ data: { workspaceId: approvalWs, userId: editor.id, role: "editor" } });
    approvalAccount = (await db.socialAccount.create({ data: { workspaceId: approvalWs, platform: "linkedin", platformAccountId: `late-a-${Date.now()}`, username: "demo", displayName: "Demo", isDemo: true } })).id;
    autoAccount = (await db.socialAccount.create({ data: { workspaceId: autoWs, platform: "linkedin", platformAccountId: `late-b-${Date.now()}`, username: "demo", displayName: "Demo", isDemo: true } })).id;
    autoPlan = (await db.contentPlan.create({ data: { workspaceId: autoWs, createdById: owner.id, name: "Plan", startDate: "2026-11-20", days: 7, postsPerDay: 1, settings: toJson({}) } })).id;
  });

  /** A post scheduled `ms` ago with its publish job due, as after an outage (the job can be due later, as for a retry). */
  async function due(workspaceId: string, accountId: string, ms: number, data: Record<string, unknown> = {}, jobRunAt?: Date) {
    const when = new Date(Date.now() - ms);
    const item = await db.contentItem.create({
      data: { workspaceId, createdById: ownerId, socialAccountId: accountId, title: "Late post", caption: "A clean LinkedIn update about our bakery.", format: "post", status: "scheduled", scheduledAt: when, ...data },
    });
    await enqueue("publish_content", `publish:${item.id}:${when.toISOString()}`, { contentId: item.id, scheduledAt: when.toISOString() }, { runAt: jobRunAt ?? when, workspaceId });
    return { item, when };
  }
  const reload = (id: string) => db.contentItem.findUniqueOrThrow({ where: { id } });
  const run = (workspaceId: string) => runDueJobs(10, ownJobs(workspaceId, "publish_content"));
  const notices = (workspaceId: string, userId = ownerId) => db.notification.findMany({ where: { workspaceId, userId, type: "publish_missed" }, orderBy: { createdAt: "asc" } });
  const refunds = (contentItemId: string) => db.usageEvent.findMany({ where: { eventType: "post_scheduled", quantity: -1, metadata: { contains: contentItemId } } });

  it("still publishes a post that is a little late", async () => {
    const { item } = await due(approvalWs, approvalAccount, 30 * 60_000);
    await run(approvalWs);
    expect((await reload(item.id)).status).toBe("published");
  });

  it("holds a post more than 2 hours late in Approved, logs it, gives back its unit and tells people once", async () => {
    const { item, when } = await due(approvalWs, approvalAccount, 3 * HOUR);
    const results = await run(approvalWs);
    expect(results.find((r) => r.type === "publish_content")?.outcome).toBe("held: missed its time");
    const after = await reload(item.id);
    expect(after).toMatchObject({ status: "approved", platformPostId: null });
    expect(after.lastError).toMatch(/^Its time, .+ \(GMT\+5:30\), passed more than 2 hours before RF Media could publish it, so it wasn't posted late/);
    const attempt = await db.publishAttempt.findFirstOrThrow({ where: { contentItemId: item.id } });
    expect(attempt).toMatchObject({ status: "missed", scheduledFor: when });
    expect(JSON.parse(attempt.response)).toEqual({ action: "held" });
    expect(await db.contentActivity.findFirst({ where: { contentItemId: item.id, action: "unscheduled" } })).not.toBeNull();
    expect(await refunds(item.id)).toHaveLength(1);
    expect(await notices(approvalWs)).toMatchObject([{ title: "1 post missed its time", link: "/app/publishing?log=missed", readAt: null }]);

    // Another in the same run of missed posts replaces that notification with the new totals.
    await due(approvalWs, approvalAccount, 5 * HOUR);
    await run(approvalWs);
    const list = await notices(approvalWs);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: "2 posts missed their time", readAt: null });
    expect(list[0]!.body).toMatch(/^2 back in Approved/);

    // Once read, the next one counts only what's new.
    await db.notification.update({ where: { id: list[0]!.id }, data: { readAt: new Date() } });
    await due(approvalWs, approvalAccount, 6 * HOUR);
    await run(approvalWs);
    const unread = (await notices(approvalWs)).filter((n) => !n.readAt);
    expect(unread).toMatchObject([{ title: "1 post missed its time" }]);
  });

  it("tells a non-admin only about their own posts, and owners about all", async () => {
    await db.notification.updateMany({ where: { workspaceId: approvalWs, type: "publish_missed" }, data: { readAt: new Date() } });
    await due(approvalWs, approvalAccount, 3 * HOUR, { createdById: editorId });
    await due(approvalWs, approvalAccount, 3 * HOUR);
    await run(approvalWs);
    const ownerUnread = (await notices(approvalWs)).filter((n) => !n.readAt);
    const editorUnread = (await notices(approvalWs, editorId)).filter((n) => !n.readAt);
    expect(ownerUnread).toMatchObject([{ title: "2 posts missed their time" }]);
    expect(editorUnread).toMatchObject([{ title: "1 post missed its time" }]);
  });

  it("lets a retry that is already under way finish, however late the post", async () => {
    const { item } = await due(approvalWs, approvalAccount, 4 * HOUR, { status: "publishing" }, new Date(Date.now() - 60_000));
    await run(approvalWs);
    expect((await reload(item.id)).status).toBe("published");
  });

  it("only checks a post caught mid-publish by an outage, and holds it when nothing went out", async () => {
    const { item } = await due(approvalWs, approvalAccount, 5 * HOUR, { status: "publishing" }, new Date(Date.now() - 4 * HOUR));
    const results = await run(approvalWs);
    expect(results.find((r) => r.type === "publish_content")?.outcome).toBe("held: missed its time");
    const after = await reload(item.id);
    expect(after).toMatchObject({ status: "approved", platformPostId: null });
    expect(after.lastError).toMatch(/It was being published when RF Media stopped.*Check LinkedIn first/);
    expect(JSON.parse((await db.publishAttempt.findFirstOrThrow({ where: { contentItemId: item.id } })).response)).toEqual({ action: "held", interrupted: true });
  });

  it("doesn't send a second reminder when a job whose reminder went out runs again", async () => {
    const { item } = await due(approvalWs, approvalAccount, 3 * HOUR, { publishMode: "reminder", platformPayload: toJson({ reminderSentAt: new Date().toISOString(), reason: "manual" }) });
    const results = await run(approvalWs);
    expect(results.find((r) => r.type === "publish_content")?.outcome).toBe("skipped: reminder already sent");
    expect((await reload(item.id)).status).toBe("scheduled");
  });

  it("leaves posts in a paused workspace for resuming, as before", async () => {
    await db.workspace.update({ where: { id: approvalWs }, data: { publishingPausedAt: new Date() } });
    const { item } = await due(approvalWs, approvalAccount, 3 * HOUR);
    const results = await run(approvalWs);
    expect(results.find((r) => r.type === "publish_content")?.outcome).toBe("skipped: publishing paused");
    expect((await reload(item.id)).status).toBe("scheduled");
    await db.workspace.update({ where: { id: approvalWs }, data: { publishingPausedAt: null } });
    await db.contentItem.update({ where: { id: item.id }, data: { status: "cancelled" } });
  });

  it("re-queues a rescheduled post whose new job is missing", async () => {
    const future = new Date(Date.now() + 2 * DAY);
    const { item } = await due(approvalWs, approvalAccount, 10 * 60_000);
    await db.contentItem.update({ where: { id: item.id }, data: { scheduledAt: future } });
    await run(approvalWs);
    expect(await db.job.findUnique({ where: { idempotencyKey: `publish:${item.id}:${future.toISOString()}` } })).toMatchObject({ status: "queued" });
    await db.job.deleteMany({ where: { idempotencyKey: `publish:${item.id}:${future.toISOString()}` } });
  });

  it("moves a fully automatic plan post to the same time on the next free day, and says why in its history", async () => {
    const { item, when } = await due(autoWs, autoAccount, 3 * HOUR, { contentPlanId: autoPlan });
    const results = await run(autoWs);
    expect(results.find((r) => r.type === "publish_content")?.outcome).toBe("moved: missed its time");
    const after = await reload(item.id);
    expect(after.status).toBe("scheduled");
    expect(after.scheduledAt!.getTime()).toBe(when.getTime() + DAY);
    const next = await db.job.findUnique({ where: { idempotencyKey: `publish:${item.id}:${after.scheduledAt!.toISOString()}` } });
    expect(next).toMatchObject({ status: "queued", type: "publish_content" });
    const attempt = await db.publishAttempt.findFirstOrThrow({ where: { contentItemId: item.id } });
    expect(JSON.parse(attempt.response)).toEqual({ action: "moved", movedTo: after.scheduledAt!.toISOString() });
    expect(await db.contentActivity.findFirst({ where: { contentItemId: item.id, action: "edited", actorUserId: null } })).toMatchObject({ note: expect.stringMatching(/^Automatic mode: Its time, .+ was moved to /) });
    expect(await refunds(item.id)).toHaveLength(0);
    await db.job.delete({ where: { id: next!.id } });
  });

  it("moves on again when another run took the same slot at the same moment", async () => {
    const taken = new Date(Date.now() + 3 * DAY);
    const other = await db.contentItem.create({ data: { workspaceId: autoWs, createdById: ownerId, socialAccountId: autoAccount, title: "Other", caption: "A clean LinkedIn update about our bakery.", format: "post", status: "scheduled", scheduledAt: taken } });
    const { item } = await due(autoWs, autoAccount, 3 * HOUR, { contentPlanId: autoPlan });
    slot.forced = taken;
    await run(autoWs);
    const after = await reload(item.id);
    expect(after.status).toBe("scheduled");
    expect(after.scheduledAt!.getTime()).toBe(taken.getTime() + DAY);
    await db.job.deleteMany({ where: { idempotencyKey: { startsWith: `publish:${item.id}:` }, status: "queued" } });
    await db.contentItem.update({ where: { id: other.id }, data: { status: "cancelled" } });
  });

  it("skips a fully automatic plan post that is more than a day late", async () => {
    const { item } = await due(autoWs, autoAccount, 26 * HOUR, { contentPlanId: autoPlan });
    await run(autoWs);
    const after = await reload(item.id);
    expect(after.status).toBe("cancelled");
    expect(after.lastError).toMatch(/couldn't be moved to a new time \(it is more than a day late\)/);
    expect(await refunds(item.id)).toHaveLength(1);
  });

  it("goes back to Approved for a post someone scheduled by hand, even in fully automatic mode", async () => {
    const { item } = await due(autoWs, autoAccount, 3 * HOUR);
    await run(autoWs);
    expect((await reload(item.id)).status).toBe("approved");
  });

  it("skips a fully automatic plan post that can't be moved, with the reason", async () => {
    await db.notification.updateMany({ where: { workspaceId: autoWs, type: "publish_missed" }, data: { readAt: new Date() } });
    const gone = await db.user.create({ data: { email: `late-gone${Date.now()}@example.test`, name: "Gone", passwordHash: "x", emailVerifiedAt: new Date() } });
    const orphanPlan = await db.contentPlan.create({ data: { workspaceId: autoWs, createdById: gone.id, name: "Orphan", startDate: "2026-11-20", days: 7, postsPerDay: 1, settings: toJson({}) } });
    const { item } = await due(autoWs, autoAccount, 3 * HOUR, { contentPlanId: orphanPlan.id });
    await run(autoWs);
    const after = await reload(item.id);
    expect(after.status).toBe("cancelled");
    expect(after.lastError).toMatch(/couldn't be moved to a new time \(the person who set up its plan is no longer in the workspace\)/);
    const unread = (await notices(autoWs)).filter((n) => !n.readAt);
    expect(unread).toHaveLength(1);
    expect(unread[0]!.body).toMatch(/^1 skipped: couldn't be moved to a new time/);
  });

  it("moves a late post by local days in its own zone, and names that zone in its notes", async () => {
    // London's clocks go back on Sun 25 Oct 2026. Each case: the account's zone, the workspace's, the planned time and the move.
    const ukWs = (await db.workspace.create({ data: { name: "Late London WS", ownerUserId: ownerId, timezone: "Europe/London", automationMode: "automatic", automaticConsentAt: new Date(), automaticConsentById: ownerId } })).id;
    await db.workspaceMember.create({ data: { workspaceId: ukWs, userId: ownerId, role: "owner" } });
    const ukPlan = (await db.contentPlan.create({ data: { workspaceId: ukWs, createdById: ownerId, name: "Plan", startDate: "2026-10-20", days: 7, postsPerDay: 1, settings: toJson({}) } })).id;
    const cases = [
      // A London account in an India workspace: Sat 10:00 BST, then Sun 10:00 GMT (not 9:00, a fixed 24 hours later).
      { workspaceId: autoWs, planId: autoPlan, accountZone: "Europe/London", zone: "Europe/London", planned: "2026-10-24T09:00:00Z", movedTo: "2026-10-25T10:00:00.000Z", labels: ["(GMT+1)", "(GMT)"] },
      // The reverse: an India account in a London workspace keeps 10:00 IST (04:30Z) whatever London's clocks do.
      { workspaceId: ukWs, planId: ukPlan, accountZone: "Asia/Kolkata", zone: "Asia/Kolkata", planned: "2026-10-24T04:30:00Z", movedTo: "2026-10-25T04:30:00.000Z", labels: ["(GMT+5:30)", "(GMT+5:30)"] },
      // No zone of its own: it follows the London workspace.
      { workspaceId: ukWs, planId: ukPlan, accountZone: null, zone: "Europe/London", planned: "2026-10-24T09:00:00Z", movedTo: "2026-10-25T10:00:00.000Z", labels: ["(GMT+1)", "(GMT)"] },
    ];
    for (const c of cases) {
      const account = await db.socialAccount.create({ data: { workspaceId: c.workspaceId, platform: "linkedin", platformAccountId: `late-zone-${Date.now()}-${Math.random()}`, username: "demo", displayName: "Demo", isDemo: true, timezone: c.accountZone } });
      const planned = new Date(c.planned);
      const item = await db.contentItem.create({
        data: { workspaceId: c.workspaceId, createdById: ownerId, socialAccountId: account.id, contentPlanId: c.planId, title: "Late post", caption: "A clean LinkedIn update about our bakery.", format: "post", status: "scheduled", scheduledAt: planned },
        include: { socialAccount: true },
      });
      const ws = await db.workspace.findUniqueOrThrow({ where: { id: c.workspaceId } });
      // Three hours late.
      expect(await handleLatePost("late-zone-job", item, ws, planned, new Date(planned.getTime() + 3 * HOUR))).toBe("moved: missed its time");
      const after = await reload(item.id);
      expect(after.scheduledAt!.toISOString(), `${c.accountZone} account in ${ws.timezone}`).toBe(c.movedTo);
      const { note } = await db.contentActivity.findFirstOrThrow({ where: { contentItemId: item.id, action: "edited", actorUserId: null } });
      expect(note).toBe(`Automatic mode: Its time, ${formatWithZone(planned, c.zone)}, passed more than 2 hours before RF Media could publish it, so it was moved to ${formatWithZone(after.scheduledAt!, c.zone)} instead of being posted late.`);
      expect(note.indexOf(c.labels[0]!)).toBeLessThan(note.lastIndexOf(c.labels[1]!));
      // Its new publish job is due already (the date is in the past): leave none behind.
      await db.job.deleteMany({ where: { idempotencyKey: { startsWith: `publish:${item.id}:` } } });
    }
  });

  it("never moves a post a person rescheduled, unscheduled or cancelled in the meantime", async () => {
    const t1 = new Date(Date.now() + 2 * DAY);
    const item = await db.contentItem.create({
      data: { workspaceId: autoWs, createdById: ownerId, socialAccountId: autoAccount, title: "Mine", caption: "A clean LinkedIn update about our bakery.", format: "post", status: "scheduled", scheduledAt: t1 },
    });
    const owner = await db.user.findUniqueOrThrow({ where: { id: ownerId } });
    const actor = { user: owner, workspace: { id: autoWs, requireApproval: false } };
    const t2 = new Date(Date.now() + 3 * DAY);
    // Its time changed.
    await expect(scheduleAt(actor, item.id, t2, { ifScheduledAt: new Date(t1.getTime() - HOUR) })).rejects.toThrow(/changed this post/);
    // Taken off the schedule (the time stays, the status doesn't).
    await db.contentItem.update({ where: { id: item.id }, data: { status: "approved" } });
    await expect(scheduleAt(actor, item.id, t2, { ifScheduledAt: t1 })).rejects.toThrow(/changed this post/);
    expect(await reload(item.id)).toMatchObject({ status: "approved", scheduledAt: t1 });
  });
});
