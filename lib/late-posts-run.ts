import "server-only";
import { db } from "@/lib/db";
import { UserError } from "@/lib/action";
import { toJson } from "@/lib/json";
import { formatInZone } from "@/lib/time";
import { recordUsage } from "@/lib/billing/entitlements";
import { scheduleAt, type ScheduleActor } from "@/lib/content-schedule";
import { nextFreeTime, SPACING_MS } from "@/lib/plan-automation";
import { MAX_MOVE_LATE_MS, MISSED_NOTICE_WINDOW_MS, missedActionOf, missedNotice, type MissedAction, type MissedCounts } from "@/lib/late-posts";

/**
 * A post whose publish job runs more than 2 hours after its time (the scheduler or the database was
 * down) is never posted late. Called by the job runner before a post starts publishing:
 * - a fully automatic plan post up to a day late moves to the same time of day on the next free day,
 *   like any plan post whose time has passed (plan-automation's nextFreeTime); one that can't be moved,
 *   or is more than a day late, is skipped;
 * - any other post goes back to Approved with a note, as when publishing resumes after a pause.
 * A post that was mid-publish when the run was held up is only checked (see the runner's recoverOnly)
 * and, if it didn't go out, held the same way. Each case is logged as a "missed" publish attempt, a held
 * or skipped post gets its scheduled-post unit back, and people get one notification for the run.
 */

type LateItem = {
  id: string;
  workspaceId: string;
  createdById: string;
  contentPlanId: string | null;
  socialAccountId: string | null;
  scheduledAt: Date | null;
  socialAccount: { timezone: string } | null;
};
type LateWorkspace = { id: string; automationMode: string; requireApproval: boolean; timezone: string };

/** A time as people read it in notes, with its zone, since the log and the calendar may use another one. */
function when(date: Date, timeZone: string) {
  const zone = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" }).formatToParts(date).find((p) => p.type === "timeZoneName")?.value;
  return `${formatInZone(date, timeZone)}${zone ? ` (${zone})` : ""}`;
}

export async function handleLatePost(jobId: string, item: LateItem, ws: LateWorkspace, planned: Date, now = new Date()): Promise<string> {
  const tz = item.socialAccount?.timezone || ws.timezone;
  const missed = `Its time, ${when(planned, tz)}, passed more than 2 hours before RF Media could publish it`;
  const automaticPlanPost = ws.automationMode === "automatic" && !ws.requireApproval && !!item.contentPlanId;

  let reason = "";
  if (automaticPlanPost) {
    if (now.getTime() - planned.getTime() > MAX_MOVE_LATE_MS) reason = "it is more than a day late";
    else {
      const moved = await moveToNextFreeTime(item, ws, planned, now, missed);
      if (moved.ok) {
        const note = `${missed}, so it was moved to ${when(moved.at, tz)} instead of being posted late.`;
        await bookkeeping(jobId, item, planned, "moved", note, { movedTo: moved.at.toISOString() }, now, `Automatic mode: ${note}`);
        return "moved: missed its time";
      }
      reason = moved.reason;
    }
  }

  const action: MissedAction = automaticPlanPost ? "skipped" : "held";
  const note =
    action === "held"
      ? `${missed}, so it wasn't posted late. Pick a new time to schedule it.`
      : `${missed}, and it couldn't be moved to a new time (${reason}), so it was skipped instead of being posted late.`;
  // Only this job's post, and only while it's still waiting: a run that started publishing it, or a
  // person who rescheduled it in the meantime, wins.
  const res = await db.contentItem.updateMany({
    where: { id: item.id, status: "scheduled", scheduledAt: planned },
    data: { status: action === "held" ? "approved" : "cancelled", lastError: note.slice(0, 1000) },
  });
  if (res.count !== 1) return "skipped: changed elsewhere";
  await bookkeeping(jobId, item, planned, action, note, {}, now, note, action === "held" ? "unscheduled" : "cancelled");
  return action === "held" ? "held: missed its time" : "skipped: missed its time";
}

/**
 * A post that was mid-publish when the run was held up for hours, and that the platform doesn't have:
 * back to Approved, for a person to check the platform and pick a new time. Never moved automatically,
 * since an attempt RF Media couldn't see (LinkedIn keeps no trace of one) may still have gone out.
 */
export async function holdInterruptedPost(jobId: string, item: LateItem, ws: { id: string; timezone: string }, planned: Date, platformName: string, now = new Date()): Promise<string> {
  const tz = item.socialAccount?.timezone || ws.timezone;
  const note = `It was being published when RF Media stopped, and its time, ${when(planned, tz)}, passed more than 2 hours ago, so it wasn't posted late. Check ${platformName} first: if the post isn't there, pick a new time to schedule it.`;
  const res = await db.contentItem.updateMany({ where: { id: item.id, status: "publishing" }, data: { status: "approved", lastError: note.slice(0, 1000) } });
  if (res.count !== 1) return "skipped: changed elsewhere";
  await bookkeeping(jobId, item, planned, "held", note, { interrupted: true }, now, note, "unscheduled");
  return "held: missed its time";
}

/** Reschedules a fully automatic plan post as the member who created its plan, with the usual checks. */
async function moveToNextFreeTime(item: LateItem, ws: LateWorkspace, planned: Date, now: Date, missed: string): Promise<{ ok: true; at: Date } | { ok: false; reason: string }> {
  const plan = item.contentPlanId ? await db.contentPlan.findUnique({ where: { id: item.contentPlanId }, select: { createdById: true } }) : null;
  if (!plan) return { ok: false, reason: "its plan was removed" };
  const member = await db.workspaceMember.findFirst({
    where: { workspaceId: ws.id, userId: plan.createdById, status: "active" },
    include: { user: { select: { id: true, emailVerifiedAt: true } } },
  });
  if (!member) return { ok: false, reason: "the person who set up its plan is no longer in the workspace" };
  const actor: ScheduleActor = { user: member.user, workspace: { id: ws.id, requireApproval: ws.requireApproval } };
  const note = `${missed}, so it was moved automatically.`;
  let at = await nextFreeTime(item.socialAccountId, item.id, planned, now);
  if (!at) return { ok: false, reason: "no free time in the next two weeks" };
  try {
    await scheduleAt(actor, item.id, at, { note, ifScheduledAt: planned });
    // Two runs moving posts of one account at once can pick the same slot, each before the other's
    // write. A run that finds another post within 3 hours of its slot moves its own post on.
    for (let i = 0; i < 3 && item.socialAccountId; i++) {
      const clash = await db.contentItem.findFirst({
        where: { socialAccountId: item.socialAccountId, id: { not: item.id }, status: { in: ["scheduled", "publishing"] }, scheduledAt: { gt: new Date(at.getTime() - SPACING_MS), lt: new Date(at.getTime() + SPACING_MS) } },
        select: { id: true },
      });
      if (!clash) break;
      const next = await nextFreeTime(item.socialAccountId, item.id, at, now);
      if (!next) break;
      await scheduleAt(actor, item.id, next, { note, ifScheduledAt: at });
      at = next;
    }
    return { ok: true, at };
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    return { ok: false, reason: err.message.replace(/\.$/, "").toLowerCase() };
  }
}

/**
 * Everything after the post's state has changed: its history, the "missed" attempt in the publishing
 * log, the scheduled-post unit back for a post that left the schedule, and the notification. None of it
 * may undo or repeat the change, so a failure is logged instead of failing the job (a retry would find
 * the post already handled).
 */
async function bookkeeping(jobId: string, item: LateItem, planned: Date, action: MissedAction, note: string, extra: Record<string, unknown>, now: Date, historyNote: string, historyAction = "edited") {
  try {
    await db.contentActivity.create({ data: { contentItemId: item.id, action: historyAction, note: historyNote.slice(0, 1000) } });
    const attemptNumber = (await db.publishAttempt.count({ where: { contentItemId: item.id } })) + 1;
    await db.publishAttempt.create({
      data: { contentItemId: item.id, jobId, attemptNumber, status: "missed", error: note.slice(0, 1000), scheduledFor: planned, response: toJson({ action, ...extra }) },
    });
    // It was counted when it was scheduled. Scheduling it again counts it again, so it gets this one back.
    if (action !== "moved") await recordUsage(item.workspaceId, null, "post_scheduled", { contentId: item.id, reason: "missed its time" }, -1);
    await notifyMissed(item.workspaceId, item.createdById, now);
  } catch (err) {
    console.error("[late-posts] couldn't record a missed post", item.id, err instanceof Error ? err.message : err);
  }
}

/**
 * One notification per person for a run of missed posts. Owners and admins hear about every post in the
 * workspace, others about their own. Each person's totals count what's new to them: missed posts since
 * they last read one of these notifications, within the last 12 hours. The notification is replaced, not
 * edited, so it's unread again and at the top of the list; only the newest one is kept, which also tidies
 * up after two runs that made one at the same moment.
 */
async function notifyMissed(workspaceId: string, creatorId: string, now: Date) {
  const admins = await db.workspaceMember.findMany({ where: { workspaceId, status: "active", role: { in: ["owner", "admin"] } }, select: { userId: true } });
  const adminIds = new Set(admins.map((m) => m.userId));
  const recipients = [...adminIds];
  if (!adminIds.has(creatorId) && (await db.workspaceMember.findFirst({ where: { workspaceId, userId: creatorId, status: "active" }, select: { userId: true } }))) {
    recipients.push(creatorId);
  }
  for (const userId of recipients) {
    const lastRead = await db.notification.findFirst({
      where: { workspaceId, userId, type: "publish_missed", readAt: { not: null } },
      orderBy: { readAt: "desc" },
      select: { readAt: true },
    });
    const since = new Date(Math.max(now.getTime() - MISSED_NOTICE_WINDOW_MS, lastRead?.readAt?.getTime() ?? 0));
    const attempts = await db.publishAttempt.findMany({
      where: { status: "missed", createdAt: { gte: since }, contentItem: { workspaceId, ...(adminIds.has(userId) ? {} : { createdById: userId }) } },
      select: { response: true },
    });
    const counts: MissedCounts = { moved: 0, held: 0, skipped: 0 };
    for (const a of attempts) {
      const action = missedActionOf(a.response);
      if (action) counts[action]++;
    }
    if (!counts.moved && !counts.held && !counts.skipped) continue;
    const { title, body } = missedNotice(counts);
    const created = await db.notification.create({ data: { workspaceId, userId, type: "publish_missed", title, body, link: "/app/publishing?log=missed" } });
    await db.notification.deleteMany({
      where: {
        workspaceId,
        userId,
        type: "publish_missed",
        readAt: null,
        id: { not: created.id },
        OR: [{ createdAt: { lt: created.createdAt } }, { createdAt: created.createdAt, id: { lt: created.id } }],
      },
    });
  }
}
