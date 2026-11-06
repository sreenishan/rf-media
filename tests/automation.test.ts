import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { toJson } from "@/lib/json";
import { enqueue } from "@/lib/jobs/queue";
import { runDueJobs } from "@/lib/jobs/runner";
import { scheduleAt } from "@/lib/content-schedule";
import { afterPlanDraft, pausePublishing, resumePublishing, runAutoContinue, setAutomationMode, stopAllScheduled } from "@/lib/automation";
import { addDays, type PlanSettings } from "@/lib/content-plan";
import { dayKey } from "@/lib/time";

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

  it("schedules clean drafts in fully automatic mode, and sends flagged ones for approval", async () => {
    await db.workspace.update({ where: { id: workspaceId }, data: { automationMode: "automatic" } });
    const { next } = await plans();
    const clean = await post("draft", later(), { contentPlanId: next.id });
    const flagged = await post("draft", later(), { contentPlanId: next.id, reviewFlags: toJson(["Check this offer"]) });
    const placeholder = await post("draft", later(), { contentPlanId: next.id, caption: "Our [add the flavour] cake is here." });
    expect(await afterPlanDraft(clean.id)).toBe("scheduled");
    expect(await afterPlanDraft(flagged.id)).toBe("review");
    expect(await afterPlanDraft(placeholder.id)).toBe("review");
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: clean.id } })).status).toBe("scheduled");
    const note = await db.contentActivity.findFirst({ where: { contentItemId: placeholder.id, action: "submitted" } });
    expect(note?.note).toMatch(/placeholder/i);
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
