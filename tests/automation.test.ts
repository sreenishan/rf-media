import { beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { toJson } from "@/lib/json";
import { enqueue } from "@/lib/jobs/queue";
import { runDueJobs } from "@/lib/jobs/runner";
import { scheduleAt } from "@/lib/content-schedule";
import { afterPlanDraft, pausePublishing, resumePublishing, runAutoContinue, runAutoStart, setAutomationMode, stopAllScheduled } from "@/lib/automation";
import { addDays, type PlanSettings } from "@/lib/content-plan";
import { dayKey, formatWithZone } from "@/lib/time";

let workspaceId: string;
let user: { id: string; name: string; emailVerifiedAt: Date | null };
let accountId: string;

beforeAll(async () => {
  const u = await db.user.create({ data: { email: `auto${Date.now()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
  user = { id: u.id, name: u.name, emailVerifiedAt: u.emailVerifiedAt };
  const ws = await db.workspace.create({ data: { name: "Automation WS", ownerUserId: u.id } });
  workspaceId = ws.id;
  await db.workspaceMember.create({ data: { workspaceId, userId: u.id, role: "owner" } });
  await db.subscription.create({ data: { workspaceId, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
  const acc = await db.socialAccount.create({ data: { workspaceId, platform: "linkedin", platformAccountId: `demo-auto-${Date.now()}`, username: "demo", displayName: "Demo", isDemo: true } });
  accountId = acc.id;
});

const actor = () => ({ user, workspace: { id: workspaceId, requireApproval: false } });

async function post(status: string, when: Date, extra: Record<string, unknown> = {}) {
  return db.contentItem.create({ data: { workspaceId, createdById: user.id, socialAccountId: accountId, title: "Post", caption: "A clean LinkedIn update about our bakery.", format: "post", status, scheduledAt: when, ...extra } });
}

async function scheduled(when: Date) {
  const item = await post("draft", when);
  await scheduleAt(actor(), item.id, when);
  return item;
}

describe("pause and resume publishing", () => {
  it("holds due posts while paused, then resumes future posts and flags missed ones", async () => {
    const pausedStart = new Date();
    await pausePublishing(workspaceId, user.id);
    // Due during the pause (scheduled before pausing, time arrives during it).
    const due = await post("scheduled", new Date(Date.now() - 1000));
    await enqueue("publish_content", `publish:${due.id}:${due.scheduledAt!.toISOString()}`, { contentId: due.id, scheduledAt: due.scheduledAt!.toISOString() }, { workspaceId });
    await db.contentItem.update({ where: { id: due.id }, data: { createdAt: pausedStart } });
    const future = await scheduled(new Date(Date.now() + 2 * 3600_000));

    await runDueJobs(20);
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: due.id } })).status).toBe("scheduled");
    expect(await db.publishAttempt.count({ where: { contentItemId: due.id } })).toBe(0);

    // Publishing now is refused while paused; later times are fine.
    const now = await post("draft", new Date());
    await expect(scheduleAt(actor(), now.id, new Date())).rejects.toThrow(/paused/i);

    const r = await resumePublishing(workspaceId, user.id);
    expect(r.missed).toBe(1);
    expect(r.requeued).toBeGreaterThanOrEqual(1);
    const missed = await db.contentItem.findUniqueOrThrow({ where: { id: due.id } });
    expect(missed.status).toBe("approved");
    expect(missed.lastError).toMatch(/passed while publishing was paused/);
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: future.id } })).status).toBe("scheduled");
    expect(await db.auditLog.count({ where: { workspaceId, action: { in: ["automation.publishing_paused", "automation.publishing_resumed"] } } })).toBe(2);
  });

  it("gives a missed post's time in its own zone, named", async () => {
    // A London account in this India workspace, and the workspace's own account.
    const london = await db.socialAccount.create({ data: { workspaceId, platform: "linkedin", platformAccountId: `demo-ldn-${Date.now()}`, username: "ldn", displayName: "London", isDemo: true, timezone: "Europe/London" } });
    await pausePublishing(workspaceId, user.id);
    const theirs = await post("scheduled", new Date(Date.now() - 60_000), { socialAccountId: london.id });
    const ours = await post("scheduled", new Date(Date.now() - 60_000));
    await resumePublishing(workspaceId, user.id);
    const noteOf = async (id: string) => (await db.contentItem.findUniqueOrThrow({ where: { id } })).lastError;
    expect(await noteOf(theirs.id)).toBe(`Its time (${formatWithZone(theirs.scheduledAt!, "Europe/London")}) passed while publishing was paused. Pick a new time to schedule it.`);
    expect(await noteOf(ours.id)).toContain(`(${formatWithZone(ours.scheduledAt!, "Asia/Kolkata")})`);
    expect(await noteOf(ours.id)).toContain("(GMT+5:30)");
  });
});

describe("stop all scheduled publishing", () => {
  it("moves future scheduled posts back to approved so their jobs do nothing", async () => {
    const a = await scheduled(new Date(Date.now() + 3600_000));
    const b = await scheduled(new Date(Date.now() + 7200_000));
    const r = await stopAllScheduled(workspaceId, user.id);
    expect(r.stopped).toBeGreaterThanOrEqual(2);
    for (const id of [a.id, b.id]) expect((await db.contentItem.findUniqueOrThrow({ where: { id } })).status).toBe("approved");
    // Even if the job ran now, a post that isn't scheduled is never published.
    await db.job.updateMany({ where: { idempotencyKey: { startsWith: `publish:${a.id}:` } }, data: { runAt: new Date(0) } });
    await runDueJobs(20);
    expect(await db.publishAttempt.count({ where: { contentItemId: a.id } })).toBe(0);
  });
});

describe("automation mode", () => {
  it("needs explicit consent and can't be combined with required approval", async () => {
    await expect(setAutomationMode(workspaceId, user, "automatic", false)).rejects.toThrow(/Confirm/);
    await db.workspace.update({ where: { id: workspaceId }, data: { requireApproval: true } });
    await expect(setAutomationMode(workspaceId, user, "automatic", true)).rejects.toThrow(/requires approval/);
    await db.workspace.update({ where: { id: workspaceId }, data: { requireApproval: false } });
    await setAutomationMode(workspaceId, user, "automatic", true);
    const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    expect(ws.automationMode).toBe("automatic");
    expect(ws.automaticConsentById).toBe(user.id);
    expect(await db.auditLog.count({ where: { workspaceId, action: "automation.mode_automatic" } })).toBe(1);
    await setAutomationMode(workspaceId, user, "approval", false);
  });
});

describe("drafts in auto-continued plans", () => {
  async function plans() {
    const first = await db.contentPlan.create({ data: { workspaceId, createdById: user.id, name: "First", startDate: "2026-11-01", days: 7, postsPerDay: 1 } });
    const next = await db.contentPlan.create({ data: { workspaceId, createdById: user.id, name: "Next", startDate: "2026-11-08", days: 7, postsPerDay: 1, continuedFromId: first.id } });
    return { first, next };
  }
  const later = () => new Date(Date.now() + 2 * 86400_000);

  it("leaves plans you made yourself alone", async () => {
    const { first } = await plans();
    const item = await post("draft", later(), { contentPlanId: first.id });
    expect(await afterPlanDraft(item.id)).toBe("manual");
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).status).toBe("draft");
  });

  it("sends drafts for approval in approval mode", async () => {
    await db.workspace.update({ where: { id: workspaceId }, data: { automationMode: "approval" } });
    const { next } = await plans();
    const item = await post("draft", later(), { contentPlanId: next.id });
    expect(await afterPlanDraft(item.id)).toBe("review");
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).status).toBe("review");
  });

  it("hands every plan post to the automatic finisher in fully automatic mode", async () => {
    await db.workspace.update({ where: { id: workspaceId }, data: { automationMode: "automatic" } });
    const { first, next } = await plans();
    const own = await post("draft", later(), { contentPlanId: first.id });
    const continued = await post("draft", later(), { contentPlanId: next.id, reviewFlags: toJson(["Check this offer"]) });
    expect(await afterPlanDraft(own.id)).toBe("automating");
    expect(await afterPlanDraft(continued.id)).toBe("automating");
    expect(await db.job.count({ where: { type: "automate_plan_post", idempotencyKey: { in: [`plan-auto:${own.id}:run`, `plan-auto:${continued.id}:run`] } } })).toBe(2);
    // Nothing is scheduled yet: the job fixes, illustrates and schedules (tests/plan-automation.test.ts).
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: own.id } })).status).toBe("draft");
    // Leave no queued jobs behind for other test files that run the drafting queue.
    await db.job.deleteMany({ where: { idempotencyKey: { in: [`plan-auto:${own.id}:run`, `plan-auto:${continued.id}:run`] } } });
    await db.workspace.update({ where: { id: workspaceId }, data: { automationMode: "approval" } });
  });
});

describe("auto-continue", () => {
  it("creates the next period once, a few days before the plan ends", async () => {
    const tz = "Asia/Kolkata";
    const today = dayKey(new Date(), tz);
    const settings: Partial<PlanSettings> = { accountIds: [accountId], categories: ["tip", "faq"], goal: "engagement", tone: "friendly", language: "English", format: "auto", length: "medium", hashtags: "few", cta: "", times: ["10:00"], notes: "", campaignId: null, outline: [] };
    // Ends in 10 days: too early.
    const early = await db.contentPlan.create({ data: { workspaceId, createdById: user.id, name: "Early", startDate: addDays(today, 3), days: 7, postsPerDay: 1, settings: toJson(settings), autoContinue: true } });
    // Ends in 2 days: due.
    const due = await db.contentPlan.create({ data: { workspaceId, createdById: user.id, name: "Due", startDate: addDays(today, -5), days: 7, postsPerDay: 1, settings: toJson(settings), autoContinue: true } });

    const r = await runAutoContinue({ limit: 5 });
    expect(r.plansContinued).toBe(1);
    const dueAfter = await db.contentPlan.findUniqueOrThrow({ where: { id: due.id } });
    expect(dueAfter.nextPlanId).not.toBeNull();
    const nextPlan = await db.contentPlan.findUniqueOrThrow({ where: { id: dueAfter.nextPlanId! } });
    expect(nextPlan.startDate).toBe(addDays(due.startDate, 7));
    expect(nextPlan.continuedFromId).toBe(due.id);
    expect(nextPlan.autoContinue).toBe(true);
    expect(await db.contentItem.count({ where: { contentPlanId: nextPlan.id, status: "idea" } })).toBe(7);
    expect((await db.contentPlan.findUniqueOrThrow({ where: { id: early.id } })).nextPlanId).toBeNull();

    // Running again doesn't create another one (the new plan isn't due for a week).
    expect((await runAutoContinue({ limit: 5 })).plansContinued).toBe(0);

    // Leave no queued drafting jobs behind for other test files that run the drafting queue.
    const ids = (await db.contentItem.findMany({ where: { contentPlanId: nextPlan.id }, select: { id: true } })).map((i) => `plan-draft:${i.id}`);
    await db.job.deleteMany({ where: { idempotencyKey: { in: ids } } });
  });
});

describe("auto-start", () => {
  it("starts a 7-day plan for a fully automatic workspace with no plan, once, on every connected account", async () => {
    const u = await db.user.create({ data: { email: `autostart${Date.now()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
    const ws = await db.workspace.create({ data: { name: "Auto Start", ownerUserId: u.id, automationMode: "automatic" } });
    await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: u.id, role: "owner" } });
    await db.subscription.create({ data: { workspaceId: ws.id, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
    const ig = await db.socialAccount.create({ data: { workspaceId: ws.id, platform: "instagram", platformAccountId: `as-ig-${Date.now()}`, username: "ig", displayName: "IG" } });
    const fb = await db.socialAccount.create({ data: { workspaceId: ws.id, platform: "facebook", platformAccountId: `as-fb-${Date.now()}`, username: "fb", displayName: "FB" } });

    await runAutoStart({ limit: 50 });
    const plans = await db.contentPlan.findMany({ where: { workspaceId: ws.id } });
    expect(plans).toHaveLength(1);
    const plan = plans[0]!;
    expect(plan).toMatchObject({ days: 7, autoContinue: true, startDate: addDays(dayKey(new Date(), ws.timezone), 1) });
    const settings = JSON.parse(plan.settings) as PlanSettings;
    expect(settings.accountIds.sort()).toEqual([ig.id, fb.id].sort());
    expect(settings.videos).toBe(true);
    expect(await db.notification.count({ where: { workspaceId: ws.id, userId: u.id } })).toBeGreaterThan(0);

    // It has a plan now: no second one.
    await runAutoStart({ limit: 50 });
    expect(await db.contentPlan.count({ where: { workspaceId: ws.id } })).toBe(1);

    const ids = (await db.contentItem.findMany({ where: { contentPlanId: plan.id }, select: { id: true } })).map((i) => `plan-draft:${i.id}`);
    await db.job.deleteMany({ where: { idempotencyKey: { in: ids } } });
  });
});

describe("one workspace's problem never stops the others", () => {
  it("logs a plan or workspace whose zone can't be read, and still continues and starts the rest", async () => {
    const settings: Partial<PlanSettings> = { accountIds: [], categories: ["tip", "faq"], goal: "engagement", tone: "friendly", language: "English", format: "auto", length: "medium", hashtags: "few", cta: "", times: ["10:00"], notes: "", campaignId: null, outline: [] };
    /** A fully automatic workspace with a connected account and a plan ending in 2 days, set to continue. */
    async function automaticWorkspace(timezone: string) {
      const u = await db.user.create({ data: { email: `iso${Date.now()}${Math.random()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
      const ws = await db.workspace.create({ data: { name: `Iso ${timezone}`, ownerUserId: u.id, automationMode: "automatic", timezone } });
      await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: u.id, role: "owner" } });
      await db.subscription.create({ data: { workspaceId: ws.id, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
      const acc = await db.socialAccount.create({ data: { workspaceId: ws.id, platform: "linkedin", platformAccountId: `iso-${Date.now()}-${Math.random()}`, username: "iso", displayName: "Iso" } });
      const today = dayKey(new Date(), "Asia/Kolkata");
      const plan = await db.contentPlan.create({ data: { workspaceId: ws.id, createdById: u.id, name: "Ending", startDate: addDays(today, -5), days: 7, postsPerDay: 1, settings: toJson({ ...settings, accountIds: [acc.id] }), autoContinue: true } });
      return { ws, plan };
    }
    // Created first, so it comes first in both runs: a zone stored before zones were checked, which the server can't read.
    const bad = await automaticWorkspace("Not/AZone");
    const good = await automaticWorkspace("Europe/London");
    // For auto-start: a workspace after the bad one with no plan at all.
    const fresh = await automaticWorkspace("America/New_York");
    await db.contentPlan.delete({ where: { id: fresh.plan.id } });
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await runAutoContinue({ limit: 5 });
      expect(errors).toHaveBeenCalledWith("[automation] couldn't continue a plan", bad.plan.id, expect.stringMatching(/time zone/i));
      expect((await db.contentPlan.findUniqueOrThrow({ where: { id: good.plan.id } })).nextPlanId).not.toBeNull();
      expect((await db.contentPlan.findUniqueOrThrow({ where: { id: bad.plan.id } })).nextPlanId).toBeNull();

      // Auto-start: the bad workspace is logged and skipped, and the one after it still gets its plan.
      await runAutoStart({ limit: 50 });
      expect(errors).toHaveBeenCalledWith("[automation] couldn't start a plan", bad.ws.id, expect.stringMatching(/time zone/i));
      expect(await db.contentPlan.count({ where: { workspaceId: fresh.ws.id } })).toBe(1);
    } finally {
      errors.mockRestore();
    }
    // Leave no queued drafting jobs behind for other test files that run the drafting queue.
    const ids = (await db.contentItem.findMany({ where: { workspaceId: { in: [bad.ws.id, good.ws.id, fresh.ws.id] } }, select: { id: true } })).map((i) => `plan-draft:${i.id}`);
    await db.job.deleteMany({ where: { idempotencyKey: { in: ids } } });
  });
});
