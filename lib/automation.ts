import "server-only";
import { db } from "@/lib/db";
import { UserError } from "@/lib/action";
import { logAudit, notify } from "@/lib/activity";
import { enqueue } from "@/lib/jobs/queue";
import { createPlanFromInput, planSchema } from "@/lib/content-plan-create";
import { addDays, parsePlanSettings } from "@/lib/content-plan";
import { dayKey, formatWithZone, postZone } from "@/lib/time";

export const AUTOMATION_MODES = ["approval", "automatic"] as const;
export type AutomationMode = (typeof AUTOMATION_MODES)[number];

/** Auto-continue creates the next plan this many days before the current one ends. */
export const CONTINUE_DAYS_BEFORE_END = 3;

// ---------------------------------------------------------------- publishing pause / stop

export async function pausePublishing(workspaceId: string, userId: string) {
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { publishingPausedAt: true } });
  if (ws.publishingPausedAt) return { alreadyPaused: true };
  await db.workspace.update({ where: { id: workspaceId }, data: { publishingPausedAt: new Date(), publishingPausedById: userId } });
  await logAudit(workspaceId, userId, "automation.publishing_paused", "workspace", workspaceId);
  await notify(workspaceId, { roles: ["owner", "admin"] }, { type: "automation", title: "Publishing paused", body: "Nothing will be published until someone resumes it on the Automation page.", link: "/app/automation" });
  return { alreadyPaused: false };
}

/**
 * Resumes publishing. Future posts are queued again; posts whose time passed during the pause are
 * moved back to Approved with a note, so nothing goes out late without someone choosing to.
 */
export async function resumePublishing(workspaceId: string, userId: string, now = new Date()) {
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { publishingPausedAt: true, timezone: true } });
  if (!ws.publishingPausedAt) return { requeued: 0, missed: 0 };
  await db.workspace.update({ where: { id: workspaceId }, data: { publishingPausedAt: null, publishingPausedById: null } });
  // Includes posts that fell due just before the pause but weren't run yet. Posts whose reminder was
  // already sent stay "scheduled" until someone marks them published, so they're left alone.
  const scheduled = await db.contentItem.findMany({
    where: { workspaceId, status: "scheduled", scheduledAt: { not: null } },
    select: { id: true, scheduledAt: true, publishMode: true, socialAccount: { select: { timezone: true } } },
  });
  let requeued = 0;
  let missed = 0;
  for (const item of scheduled) {
    const when = item.scheduledAt!;
    if (item.publishMode === "reminder" && when.getTime() < now.getTime()) continue;
    if (when.getTime() >= now.getTime() + 30_000) {
      await enqueue("publish_content", `publish:${item.id}:${when.toISOString()}`, { contentId: item.id, scheduledAt: when.toISOString() }, { runAt: when, workspaceId, rearm: true });
      requeued++;
    } else {
      // In the post's own zone, named, as Studio shows it.
      const note = `Its time (${formatWithZone(when, postZone(item.socialAccount, ws.timezone))}) passed while publishing was paused. Pick a new time to schedule it.`;
      const moved = await db.contentItem.updateMany({ where: { id: item.id, status: "scheduled" }, data: { status: "approved", lastError: note } });
      if (moved.count) {
        await db.contentActivity.create({ data: { contentItemId: item.id, actorUserId: userId, action: "unscheduled", note } });
        missed++;
      }
    }
  }
  await logAudit(workspaceId, userId, "automation.publishing_resumed", "workspace", workspaceId, { requeued, missed });
  if (missed) {
    await notify(workspaceId, { roles: ["owner", "admin"] }, { type: "automation", title: `${missed} post${missed === 1 ? "" : "s"} missed ${missed === 1 ? "its" : "their"} time during the pause`, body: "They're back in Approved. Pick new times to schedule them.", link: "/app/calendar?view=list" });
  }
  return { requeued, missed };
}

/** Moves every post scheduled for the future back to Approved. Their queued jobs then do nothing. */
export async function stopAllScheduled(workspaceId: string, userId: string, now = new Date()) {
  const items = await db.contentItem.findMany({ where: { workspaceId, status: "scheduled", scheduledAt: { gt: now } }, select: { id: true } });
  if (!items.length) return { stopped: 0 };
  const ids = items.map((i) => i.id);
  const res = await db.contentItem.updateMany({ where: { id: { in: ids }, status: "scheduled" }, data: { status: "approved" } });
  await db.contentActivity.createMany({ data: ids.map((id) => ({ contentItemId: id, actorUserId: userId, action: "unscheduled", note: "Removed from the schedule by “Stop all scheduled publishing”." })) });
  await logAudit(workspaceId, userId, "automation.stopped_all", "workspace", workspaceId, { stopped: res.count });
  await notify(workspaceId, { roles: ["owner", "admin"] }, { type: "automation", title: "All scheduled publishing stopped", body: `${res.count} post${res.count === 1 ? "" : "s"} moved back to Approved.`, link: "/app/calendar?view=list" });
  return { stopped: res.count };
}

// ---------------------------------------------------------------- mode

/**
 * Switches the automation mode. Fully automatic needs explicit consent, can't be combined with
 * "require approval", and is recorded in the audit log with who agreed and when.
 */
export async function setAutomationMode(workspaceId: string, user: { id: string; name: string; emailVerifiedAt: Date | null }, mode: AutomationMode, consent: boolean) {
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { automationMode: true, requireApproval: true } });
  if (mode === ws.automationMode) return;
  if (mode === "automatic") {
    if (!consent) throw new UserError("Confirm that you understand posts will be published without review.");
    if (ws.requireApproval) throw new UserError("This workspace requires approval before scheduling. Turn that off on the Team page first, or keep approval mode.");
    if (!user.emailVerifiedAt) throw new UserError("Verify your email address before turning on fully automatic mode.");
    await db.workspace.update({ where: { id: workspaceId }, data: { automationMode: "automatic", automaticConsentAt: new Date(), automaticConsentById: user.id } });
    await logAudit(workspaceId, user.id, "automation.mode_automatic", "workspace", workspaceId, { consent: "Posts created by automation may be scheduled and published without review." });
    await notify(workspaceId, { roles: ["owner", "admin"] }, { type: "automation", title: "Fully automatic mode turned on", body: `${user.name} allowed automation to schedule posts without review.`, link: "/app/automation" });
  } else {
    await db.workspace.update({ where: { id: workspaceId }, data: { automationMode: "approval", automaticConsentAt: null, automaticConsentById: null } });
    await logAudit(workspaceId, user.id, "automation.mode_approval", "workspace", workspaceId);
  }
}

// ---------------------------------------------------------------- after a plan draft is written

/**
 * Called when a content-plan draft has been written. In fully automatic mode every plan post is handed
 * to the "automate_plan_post" job (lib/plan-automation): it fixes flagged claims, makes a photo when the
 * post has none, and schedules it. In approval mode, drafts of plans that auto-continue created go for
 * approval; plans you made yourself stay as drafts.
 */
export async function afterPlanDraft(contentId: string): Promise<"manual" | "review" | "automating"> {
  const item = await db.contentItem.findUnique({ where: { id: contentId }, select: { id: true, status: true, workspaceId: true, contentPlanId: true } });
  if (!item?.contentPlanId || item.status !== "draft") return "manual";
  const plan = await db.contentPlan.findUnique({ where: { id: item.contentPlanId }, select: { continuedFromId: true } });
  if (!plan) return "manual";
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: item.workspaceId }, select: { automationMode: true, requireApproval: true } });
  if (ws.automationMode === "automatic" && !ws.requireApproval) {
    await enqueue("automate_plan_post", `plan-auto:${item.id}:run`, { contentId: item.id }, { workspaceId: item.workspaceId, maxAttempts: 3 });
    return "automating";
  }
  if (!plan.continuedFromId) return "manual";
  const moved = await db.contentItem.updateMany({ where: { id: item.id, status: "draft" }, data: { status: "review" } });
  if (moved.count) await db.contentActivity.create({ data: { contentItemId: item.id, action: "submitted", note: "Sent for approval automatically. Approval mode: automation never schedules posts on its own." } });
  return "review";
}

// ---------------------------------------------------------------- auto-continue

/**
 * Creates the next period for plans set to continue, a few days before they end, with the same
 * settings. Runs from the scheduler; `limit` keeps one run short (each plan makes one AI call).
 */
export async function runAutoContinue(opts: { now?: Date; limit?: number } = {}) {
  const now = opts.now ?? new Date();
  const plans = await db.contentPlan.findMany({
    where: { autoContinue: true, nextPlanId: null },
    include: { workspace: { select: { id: true, timezone: true, automationMode: true } } },
    orderBy: { createdAt: "asc" },
  });
  let created = 0;
  for (const plan of plans) {
    if (created >= (opts.limit ?? 1)) break;
    // Each plan on its own: one that fails unexpectedly (say its workspace's zone can't be read) is
    // logged and tried again next run, and never stops the other plans from continuing.
    try {
      const tz = plan.workspace.timezone;
      const today = dayKey(now, tz);
      const nextStart = addDays(plan.startDate, plan.days);
      if (today < addDays(nextStart, -CONTINUE_DAYS_BEFORE_END)) continue;
      const settings = parsePlanSettings(plan.settings);
      const startDate = nextStart > today ? nextStart : addDays(today, 1);
      const note = async (text: string) => {
        if (plan.autoContinueNote === text) return;
        await db.contentPlan.update({ where: { id: plan.id }, data: { autoContinueNote: text } });
        await notify(plan.workspaceId, { userIds: [plan.createdById], roles: ["owner", "admin"] }, { type: "automation", title: `Couldn't plan the next ${plan.days} days`, body: text, link: `/app/studio/plan/${plan.id}` });
      };
      const member = await db.workspaceMember.findFirst({ where: { workspaceId: plan.workspaceId, userId: plan.createdById, status: "active" } });
      if (!member) {
        await note("The person who set up this plan is no longer in the workspace. Turn auto-continue on again from your own account.");
        continue;
      }
      // Fully automatic mode covers every connected account (newly connected ones join the next period).
      const accounts =
        plan.workspace.automationMode === "automatic"
          ? await automaticAccounts(plan.workspaceId)
          : await db.socialAccount.findMany({ where: { id: { in: settings.accountIds }, workspaceId: plan.workspaceId, connectionStatus: { not: "disconnected" } }, select: { id: true } });
      const parsed = planSchema.safeParse({
        name: "",
        accountIds: accounts.map((a) => a.id),
        days: plan.days,
        startDate,
        postsPerDay: plan.postsPerDay,
        categories: settings.categories,
        goal: settings.goal,
        tone: settings.tone,
        language: settings.language,
        format: settings.format,
        videos: settings.videos,
        length: settings.length,
        hashtags: settings.hashtags,
        cta: settings.cta,
        times: settings.times,
        notes: settings.notes,
        campaignId: settings.campaignId,
      });
      if (!parsed.success) {
        await note(accounts.length ? "This plan's settings are no longer valid. Create the next plan by hand." : "None of this plan's accounts are connected any more.");
        continue;
      }
      // Counted before it's made, so a failure partway (even after the plan is saved) can't start another plan,
      // and AI call, this run. A UserError comes before anything is saved, so it gives the count back.
      created++;
      try {
        // The plan's times are converted in each account's own zone (createPlanFromInput); the workspace's zone sets its days.
        const { planId, posts } = await createPlanFromInput({ id: plan.workspaceId, timezone: tz }, plan.createdById, parsed.data, { continuedFromId: plan.id, autoContinue: true });
        await db.contentPlan.update({ where: { id: plan.id }, data: { nextPlanId: planId, autoContinueNote: null } });
        await logAudit(plan.workspaceId, null, "content_plan.continued", "content_plan", planId, { from: plan.id, posts, mode: plan.workspace.automationMode });
        await notify(plan.workspaceId, { userIds: [plan.createdById], roles: ["owner", "admin"] }, {
          type: "automation",
          title: `The next ${plan.days} days were planned automatically`,
          body:
            plan.workspace.automationMode === "automatic"
              ? `${posts} posts are being written, illustrated and scheduled automatically.`
              : `${posts} posts are being written and will go to Approvals for review.`,
          link: `/app/studio/plan/${planId}`,
        });
      } catch (err) {
        if (!(err instanceof UserError)) throw err;
        created--;
        await note(err.message);
      }
    } catch (err) {
      console.error("[automation] couldn't continue a plan", plan.id, err instanceof Error ? err.message : err);
    }
  }
  return { plansContinued: created };
}

/** The accounts a fully automatic plan posts to: every connected account, oldest first (a plan holds up to 4). */
async function automaticAccounts(workspaceId: string) {
  return db.socialAccount.findMany({ where: { workspaceId, connectionStatus: "connected", isDemo: false }, select: { id: true }, orderBy: { createdAt: "asc" }, take: 4 });
}

/** The length of a plan started automatically. */
export const AUTO_START_DAYS = 7;

/**
 * Fully automatic workspaces never run out of plans: one with connected accounts and no current or
 * upcoming plan gets a 7-day plan starting tomorrow, set to continue, with the brand's tone and
 * language, its content pillars (or the standard mix), and about one video in three. Runs from the
 * scheduler, at most `limit` workspaces per run (each plan makes one AI call).
 */
export async function runAutoStart(opts: { now?: Date; limit?: number } = {}) {
  const now = opts.now ?? new Date();
  const workspaces = await db.workspace.findMany({
    where: { automationMode: "automatic", requireApproval: false, socialAccounts: { some: { connectionStatus: "connected", isDemo: false } } },
    select: { id: true, timezone: true, ownerUserId: true },
    orderBy: { createdAt: "asc" },
  });
  let started = 0;
  for (const ws of workspaces) {
    if (started >= (opts.limit ?? 1)) break;
    let counted = false;
    // Each workspace on its own: one that fails (say its zone can't be read) is logged and tried again
    // next run, and never stops the others from getting their plans.
    try {
      const today = dayKey(now, ws.timezone);
      const plans = await db.contentPlan.findMany({ where: { workspaceId: ws.id }, select: { startDate: true, days: true } });
      if (plans.some((p) => addDays(p.startDate, p.days) > today)) continue;
      const owner = await db.workspaceMember.findFirst({ where: { workspaceId: ws.id, userId: ws.ownerUserId, status: "active" }, include: { user: { select: { emailVerifiedAt: true } } } });
      if (!owner?.user.emailVerifiedAt) continue;
      const [accounts, pillars, brand] = await Promise.all([
        automaticAccounts(ws.id),
        db.contentPillar.findMany({ where: { workspaceId: ws.id }, select: { id: true }, take: 10 }),
        db.brandProfile.findUnique({ where: { workspaceId: ws.id }, select: { tone: true, languages: true } }),
      ]);
      const languages = (() => {
        try {
          return JSON.parse(brand?.languages ?? "[]") as string[];
        } catch {
          return [];
        }
      })();
      const parsed = planSchema.safeParse({
        name: "",
        accountIds: accounts.map((a) => a.id),
        days: AUTO_START_DAYS,
        startDate: addDays(today, 1),
        postsPerDay: 1,
        categories: pillars.length ? pillars.map((p) => `pillar:${p.id}`) : ["tip", "spotlight", "faq", "engage"],
        goal: "engagement",
        tone: brand?.tone || "friendly",
        language: languages[0] || "English",
        format: "auto",
        videos: true,
        length: "medium",
        hashtags: "recommended",
        cta: "",
        times: [],
        notes: "",
        campaignId: null,
      });
      if (!parsed.success) continue;
      // Counted before it's made, so a failure partway (even after the plan is saved) can't start another plan,
      // and AI call, this run. A UserError comes before anything is saved, so it gives the count back (below).
      started++;
      counted = true;
      // Starts tomorrow in the workspace's days; each account's posts go out at its own best or default times in its own zone.
      const { planId, posts } = await createPlanFromInput({ id: ws.id, timezone: ws.timezone }, ws.ownerUserId, parsed.data, { autoContinue: true });
      await logAudit(ws.id, null, "content_plan.auto_started", "content_plan", planId, { posts });
      await notify(ws.id, { userIds: [ws.ownerUserId], roles: ["owner", "admin"] }, {
        type: "automation",
        title: "A new content plan was started automatically",
        body: `${posts} posts for the next ${AUTO_START_DAYS} days are being written, illustrated and scheduled.`,
        link: `/app/studio/plan/${planId}`,
      });
    } catch (err) {
      if (err instanceof UserError && counted) started--;
      if (err instanceof UserError) console.warn("[automation] couldn't start a plan", ws.id, err.message);
      else console.error("[automation] couldn't start a plan", ws.id, err instanceof Error ? err.message : err);
    }
  }
  return { plansStarted: started };
}
