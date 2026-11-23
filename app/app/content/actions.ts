"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import type { WorkspaceContext } from "@/lib/workspace";
import { contentSchema, generateSchema, scheduleSchema } from "@/lib/validation";
import { parseJson, toJson } from "@/lib/json";
import { generateContent } from "@/lib/ai/generate";
import { currentFlags, reviewContent } from "@/lib/ai/review";
import { assertCan, recordUsage, usageThisMonth, aiLimit } from "@/lib/billing/entitlements";
import { ownJobs, runDueJobs } from "@/lib/jobs/runner";
import { logAudit, notify } from "@/lib/activity";
import { statusMeta } from "@/lib/content";
import { runRecurringPosts } from "@/lib/recurrence-run";
import { loadBrandContext } from "@/lib/brand-context";
import { scheduleAt } from "@/lib/content-schedule";
import { dateAtNoonUtc, describeRecurrence, isDateKey } from "@/lib/recurrence";
import { dayKey, postZone } from "@/lib/time";
import { enqueue } from "@/lib/jobs/queue";
import { automationJobKey } from "@/lib/plan-automation";
import { autoFinishable } from "@/lib/automation-rules";

const idSchema = z.object({ id: z.string().uuid() });

function revalidateContent(id?: string) {
  revalidatePath("/app", "layout");
  if (id) revalidatePath(`/app/studio/${id}`);
}

async function getItem(ctx: WorkspaceContext, id: string) {
  const item = await db.contentItem.findFirst({ where: { id, workspaceId: ctx.workspace.id }, include: { socialAccount: true } });
  if (!item) throw new UserError("This post no longer exists.");
  return item;
}

/** Brand details for the AI (shared with repurposing). */
const brandContext = loadBrandContext;

async function activity(contentItemId: string, actorUserId: string, action: string, note = "") {
  await db.contentActivity.create({ data: { contentItemId, actorUserId, action, note } });
}

/**
 * In a workspace that requires approval, an approval covers the content that was approved. Saving an
 * edit or restoring a version sends an approved, scheduled or failed post back to draft: its queued
 * publish job then skips it, and scheduling or retrying it needs a new approval.
 */
function approvalReset(ctx: WorkspaceContext, status: string) {
  if (!ctx.workspace.requireApproval || !["approved", "scheduled", "failed"].includes(status)) return null;
  return { status: "draft", approvedById: null, approvedAt: null };
}
const BACK_TO_DRAFT = "Because this workspace requires approval, the post went back to draft.";

/**
 * Updates a post only if it still has the status it was read with. In between, a publish job may
 * have started publishing it or an approver may have acted on it, and this change must not land on
 * top of that (an edit would skip the approval reset, or change a post that is going out).
 */
async function updateIfStatus(id: string, status: string, data: Prisma.ContentItemUncheckedUpdateManyInput) {
  const res = await db.contentItem.updateMany({ where: { id, status }, data });
  if (res.count === 1) return;
  const now = await db.contentItem.findUnique({ where: { id }, select: { status: true } });
  if (!now) throw new UserError("This post no longer exists.");
  throw new UserError(now.status === "publishing" ? "This post is being published right now." : "Someone else changed this post just now. Please try again.");
}

// ---------------------------------------------------------------- AI generation

export const generateDraft = workspaceAction("content.create", generateSchema, async (input, ctx) => {
  await assertCan(ctx.workspace.id, { meter: "ai_generation" });
  const brand = await brandContext(ctx.workspace.id);
  const pillar = input.pillarId ? await db.contentPillar.findFirst({ where: { id: input.pillarId, workspaceId: ctx.workspace.id } }) : null;
  const result = await generateContent(input, brand, pillar?.name ?? null);
  const localFlags = reviewContent({ platform: input.platform, format: input.format, ...result.content }, brand);
  const flags = [...new Set([...result.content.reviewFlags, ...localFlags])];
  await recordUsage(ctx.workspace.id, ctx.user.id, "ai_generation", {
    provider: result.provider,
    model: result.model,
    promptVersion: result.promptVersion,
    partial: input.fields ?? null,
  });
  const ent = await assertCan(ctx.workspace.id, {}).catch(() => null);
  const used = await usageThisMonth(ctx.workspace.id, "ai_generation");
  return {
    ok: true,
    data: {
      content: { ...result.content, reviewFlags: flags },
      provider: result.provider,
      model: result.model,
      usage: { used, limit: ent ? aiLimit(ent.plan) : null },
    },
  };
});

// ---------------------------------------------------------------- Save / versions

export const saveContent = workspaceAction("content.create", contentSchema, async (input, ctx) => {
  await assertCan(ctx.workspace.id, { write: true });
  if (input.socialAccountId) {
    const ok = await db.socialAccount.count({ where: { id: input.socialAccountId, workspaceId: ctx.workspace.id } });
    if (!ok) throw new UserError("Choose an account from this workspace.");
  }
  if (input.contentPillarId && !(await db.contentPillar.count({ where: { id: input.contentPillarId, workspaceId: ctx.workspace.id } }))) {
    throw new UserError("That content pillar doesn't exist.");
  }
  if (input.campaignId && !(await db.campaign.count({ where: { id: input.campaignId, workspaceId: ctx.workspace.id } }))) {
    throw new UserError("That campaign doesn't exist.");
  }
  const account = input.socialAccountId ? await db.socialAccount.findUnique({ where: { id: input.socialAccountId } }) : null;
  const brand = await brandContext(ctx.workspace.id);
  const autoFlags = reviewContent({ platform: account?.platform ?? "instagram", ...input }, brand);
  // AI flags about text that has since been edited away no longer apply.
  const postText = [input.title, input.hook, input.caption, input.script, input.cta, input.altText, input.hashtags.join(" ")].join("\n");
  const kept = currentFlags(input.reviewFlags.filter((f) => !f.startsWith("Uses “")), postText);
  const reviewFlags = [...new Set([...kept, ...autoFlags])];

  const fields = {
    socialAccountId: input.socialAccountId ?? null,
    campaignId: input.campaignId ?? null,
    contentPillarId: input.contentPillarId ?? null,
    title: input.title,
    goal: input.goal,
    format: input.format,
    hook: input.hook,
    caption: input.caption,
    script: input.script,
    cta: input.cta,
    hashtags: toJson(input.hashtags.map((h) => h.replace(/^#/, ""))),
    altText: input.altText,
    mediaAssetIds: toJson(input.mediaAssetIds),
    reviewFlags: toJson(reviewFlags),
    aiAssisted: input.aiAssisted,
  };

  let id = input.id;
  let message = "Draft saved.";
  if (id) {
    const existing = await getItem(ctx, id);
    if (["published", "publishing"].includes(existing.status)) throw new UserError("Published posts can't be edited. Duplicate it to make a new version.");
    let statusPatch = {};
    const reset = approvalReset(ctx, existing.status);
    if (reset) {
      statusPatch = reset;
      message = `Saved. ${BACK_TO_DRAFT}`;
    } else if (input.status && ["idea", "draft"].includes(existing.status)) {
      statusPatch = { status: input.status };
    }
    await updateIfStatus(id, existing.status, { ...fields, ...statusPatch, aiAssisted: existing.aiAssisted || input.aiAssisted });
  } else {
    const created = await db.contentItem.create({
      data: { ...fields, workspaceId: ctx.workspace.id, createdById: ctx.user.id, status: input.status ?? "draft" },
    });
    id = created.id;
    await activity(id, ctx.user.id, "created", input.aiAssisted ? "Created with AI assistance." : "");
  }

  // Version history: store a snapshot when content changed.
  const snapshot = toJson({ title: input.title, hook: input.hook, caption: input.caption, script: input.script, cta: input.cta, hashtags: input.hashtags, altText: input.altText, format: input.format });
  const last = await db.contentVersion.findFirst({ where: { contentItemId: id }, orderBy: { versionNumber: "desc" } });
  if (!last || last.snapshot !== snapshot) {
    await db.contentVersion.create({ data: { contentItemId: id, versionNumber: (last?.versionNumber ?? 0) + 1, snapshot, createdById: ctx.user.id } });
  }
  revalidateContent(id);
  return { ok: true, data: { id, reviewFlags }, message };
});

export const restoreVersion = workspaceAction("content.create", z.object({ id: z.string().uuid(), versionNumber: z.number().int().positive() }), async ({ id, versionNumber }, ctx) => {
  const item = await getItem(ctx, id);
  if (["published", "publishing"].includes(item.status)) throw new UserError("Published posts can't be edited.");
  const v = await db.contentVersion.findUnique({ where: { contentItemId_versionNumber: { contentItemId: id, versionNumber } } });
  if (!v) throw new UserError("Version not found.");
  const s = parseJson<Record<string, unknown>>(v.snapshot, {});
  // Restoring is an edit like any other: it can bring back text the approver never approved.
  const reset = approvalReset(ctx, item.status);
  await updateIfStatus(id, item.status, {
    title: String(s.title ?? ""),
    hook: String(s.hook ?? ""),
    caption: String(s.caption ?? ""),
    script: String(s.script ?? ""),
    cta: String(s.cta ?? ""),
    hashtags: toJson(Array.isArray(s.hashtags) ? s.hashtags : []),
    altText: String(s.altText ?? ""),
    ...reset,
  });
  await activity(id, ctx.user.id, "edited", `Restored version ${versionNumber}.`);
  revalidateContent(id);
  return { ok: true, message: reset ? `Restored version ${versionNumber}. ${BACK_TO_DRAFT}` : `Restored version ${versionNumber}.` };
});

// ---------------------------------------------------------------- Approval workflow

export const submitForReview = workspaceAction("content.create", idSchema, async ({ id }, ctx) => {
  const item = await getItem(ctx, id);
  if (!["idea", "draft", "failed"].includes(item.status)) throw new UserError(`A post that is ${statusMeta(item.status).label.toLowerCase()} can't be submitted.`);
  if (!item.caption.trim() && !item.hook.trim()) throw new UserError("Add a caption before submitting for review.");
  await db.contentItem.update({ where: { id }, data: { status: "review", rejectionReason: null } });
  await activity(id, ctx.user.id, "submitted");
  await notify(ctx.workspace.id, { roles: ["owner", "admin", "approver", "client"] }, {
    type: "approval_requested",
    title: "Content waiting for approval",
    body: `${ctx.user.name} submitted “${item.title || item.hook || "Untitled"}”.`,
    link: `/app/approvals`,
  });
  revalidateContent(id);
  return { ok: true, message: "Submitted for approval." };
});

export const approveContent = workspaceAction("content.approve", z.object({ id: z.string().uuid(), note: z.string().max(500).default("") }), async ({ id, note }, ctx) => {
  const item = await getItem(ctx, id);
  if (item.status !== "review") throw new UserError("Only posts in review can be approved.");
  await db.contentItem.update({ where: { id }, data: { status: "approved", approvedById: ctx.user.id, approvedAt: new Date(), rejectionReason: null } });
  await activity(id, ctx.user.id, "approved", note);
  await logAudit(ctx.workspace.id, ctx.user.id, "content.approved", "content_item", id);
  await notify(ctx.workspace.id, { userIds: [item.createdById] }, { type: "approved", title: "Your post was approved", body: item.title || item.hook || "", link: `/app/studio/${id}` });
  revalidateContent(id);
  return { ok: true, message: "Approved. It can now be scheduled." };
});

export const rejectContent = workspaceAction("content.approve", z.object({ id: z.string().uuid(), reason: z.string().trim().min(3, "Tell the author what to change").max(1000) }), async ({ id, reason }, ctx) => {
  const item = await getItem(ctx, id);
  if (item.status !== "review") throw new UserError("Only posts in review can be sent back.");
  await db.contentItem.update({ where: { id }, data: { status: "draft", rejectionReason: reason } });
  await activity(id, ctx.user.id, "rejected", reason);
  await notify(ctx.workspace.id, { userIds: [item.createdById] }, { type: "rejected", title: "Changes requested", body: reason, link: `/app/studio/${id}` });
  revalidateContent(id);
  return { ok: true, message: "Sent back with your feedback." };
});

export const addComment = workspaceAction("view", z.object({ id: z.string().uuid(), note: z.string().trim().min(1).max(1000) }), async ({ id, note }, ctx) => {
  await getItem(ctx, id);
  await activity(id, ctx.user.id, "comment", note);
  revalidateContent(id);
  return { ok: true };
});

// ---------------------------------------------------------------- Scheduling & publishing

export const scheduleContent = workspaceAction("content.publish", scheduleSchema, async ({ id, scheduledAt }, ctx) => {
  if (scheduledAt.getTime() < Date.now() + 60_000) throw new UserError("Pick a time at least a minute from now, or use Publish now.");
  if (scheduledAt.getTime() > Date.now() + 365 * 86400_000) throw new UserError("You can schedule up to a year ahead.");
  await scheduleAt(ctx, id, scheduledAt);
  revalidateContent(id);
  return { ok: true, message: "Scheduled." };
});

export const publishNow = workspaceAction("content.publish", idSchema, async ({ id }, ctx) => {
  await scheduleAt(ctx, id, new Date());
  // Only this workspace's due posts: never someone else's backlog in this person's request.
  await runDueJobs(5, ownJobs(ctx.workspace.id, "publish_content"));
  const item = await db.contentItem.findUnique({ where: { id } });
  revalidateContent(id);
  if (item?.status === "published") return { ok: true, message: "Published." };
  if (item?.publishMode === "reminder") return { ok: true, message: "Ready to post manually — copy the content and mark it published." };
  if (item?.status === "failed") throw new UserError(item.lastError ?? "Publishing failed.");
  return { ok: true, message: "Queued for publishing." };
});

/**
 * Fully automatic mode: finish a plan post that is still a draft (for example one written before the mode
 * was turned on): fix flagged claims, make its photo or video, and schedule it at its planned time.
 */
export const finishAutomatically = workspaceAction("content.publish", idSchema, async ({ id }, ctx) => {
  const item = await getItem(ctx, id);
  if (!autoFinishable(item, ctx.workspace)) throw new UserError("Only drafts from a content plan can be finished automatically, in fully automatic mode.");
  if (!item.caption.trim()) throw new UserError("This post has no caption yet.");
  await enqueue("automate_plan_post", automationJobKey(id), { contentId: id }, { workspaceId: ctx.workspace.id, maxAttempts: 3, rearm: true });
  await activity(id, ctx.user.id, "edited", "Sent to fully automatic mode to be finished and scheduled.");
  revalidateContent(id);
  return { ok: true, message: "Finishing it automatically. This takes a minute or two (a little longer for a video)." };
});

export const unscheduleContent = workspaceAction("content.publish", idSchema, async ({ id }, ctx) => {
  const item = await getItem(ctx, id);
  if (item.status !== "scheduled") throw new UserError("This post isn't scheduled.");
  await updateIfStatus(id, "scheduled", { status: item.approvedAt ? "approved" : "draft", publishMode: "direct" });
  await activity(id, ctx.user.id, "cancelled", "Removed from schedule.");
  revalidateContent(id);
  return { ok: true, message: "Removed from the schedule." };
});

export const retryPublish = workspaceAction("content.publish", idSchema, async ({ id }, ctx) => {
  const item = await getItem(ctx, id);
  if (item.status !== "failed") {
    // Usually the studio's Retry right after saving an edit, which sent the post back to draft.
    if (ctx.workspace.requireApproval && item.status === "draft") throw new UserError("This post was edited, so it needs approval again before it can go out. Submit it for review first.");
    throw new UserError("Only failed posts can be retried.");
  }
  if (item.platformPostId) throw new UserError("The platform already confirmed this post; it won't be sent again.");
  await scheduleAt(ctx, id, new Date());
  await runDueJobs(5, ownJobs(ctx.workspace.id, "publish_content"));
  revalidateContent(id);
  const after = await db.contentItem.findUnique({ where: { id } });
  if (after?.status === "failed") throw new UserError(after.lastError ?? "Publishing failed again.");
  return { ok: true, message: after?.status === "published" ? "Published." : "Retry queued." };
});

export const markPublished = workspaceAction(
  "content.publish",
  z.object({ id: z.string().uuid(), url: z.string().trim().url("Enter the post's URL").max(500).or(z.literal("")) }),
  async ({ id, url }, ctx) => {
    const item = await getItem(ctx, id);
    if (!["scheduled", "approved", "failed"].includes(item.status)) throw new UserError("This post can't be marked as published.");
    // A publish job may have picked the post up since it was read. Marking it now wouldn't stop that
    // job, so the platform would get the post as well as the one posted by hand.
    await updateIfStatus(id, item.status, { status: "published", publishedAt: new Date(), publishedUrl: url || null, publishMode: "reminder", lastError: null });
    await activity(id, ctx.user.id, "published", item.status === "failed" ? "Marked as published manually: the post is on the platform after all." : "Marked as published manually (reminder workflow).");
    revalidateContent(id);
    return { ok: true, message: "Marked as published." };
  },
);

export const cancelContent = workspaceAction("content.create", idSchema, async ({ id }, ctx) => {
  const item = await getItem(ctx, id);
  if (["published", "publishing"].includes(item.status)) throw new UserError("Published posts can't be cancelled.");
  await updateIfStatus(id, item.status, { status: "cancelled", scheduledAt: null });
  await activity(id, ctx.user.id, "cancelled");
  revalidateContent(id);
  return { ok: true, message: "Post cancelled." };
});

export const duplicateContent = workspaceAction("content.create", idSchema, async ({ id }, ctx) => {
  const item = await getItem(ctx, id);
  const copy = await db.contentItem.create({
    data: {
      workspaceId: ctx.workspace.id,
      createdById: ctx.user.id,
      socialAccountId: item.socialAccountId,
      campaignId: item.campaignId,
      contentPillarId: item.contentPillarId,
      title: item.title ? `${item.title} (copy)` : "",
      goal: item.goal,
      format: item.format,
      hook: item.hook,
      caption: item.caption,
      script: item.script,
      cta: item.cta,
      hashtags: item.hashtags,
      altText: item.altText,
      mediaAssetIds: item.mediaAssetIds,
      reviewFlags: item.reviewFlags,
      aiAssisted: item.aiAssisted,
      status: "draft",
    },
  });
  await activity(copy.id, ctx.user.id, "created", "Duplicated from another post.");
  revalidateContent();
  return { ok: true, data: { id: copy.id }, message: "Duplicated as a new draft." };
});

export const deleteContent = workspaceAction("content.create", idSchema, async ({ id }, ctx) => {
  const item = await getItem(ctx, id);
  if (item.status === "publishing") throw new UserError("This post is being published right now.");
  // Copies of a deleted recurring post become ordinary drafts instead of pointing at nothing.
  await db.contentItem.updateMany({ where: { workspaceId: ctx.workspace.id, recurrenceSourceId: id }, data: { recurrenceSourceId: null, recurrenceOccurrence: null } });
  await db.contentItem.delete({ where: { id } });
  await logAudit(ctx.workspace.id, ctx.user.id, "content.deleted", "content_item", id, { status: item.status });
  revalidateContent();
  return { ok: true, message: "Post deleted." };
});

/** Quick-create an idea or draft from the calendar or strategy planner. */
export const quickCreate = workspaceAction(
  "content.create",
  z.object({
    title: z.string().trim().min(2, "Give it a short title").max(200),
    socialAccountId: z.string().uuid().nullable().optional(),
    contentPillarId: z.string().uuid().nullable().optional(),
    format: contentSchema.shape.format,
    goal: z.string().max(40).default("engagement"),
    plannedFor: z.coerce.date().optional(),
    hook: z.string().max(500).default(""),
    cta: z.string().max(500).default(""),
  }),
  async (input, ctx) => {
    await assertCan(ctx.workspace.id, { write: true });
    if (input.socialAccountId && !(await db.socialAccount.count({ where: { id: input.socialAccountId, workspaceId: ctx.workspace.id } }))) throw new UserError("Unknown account.");
    if (input.contentPillarId && !(await db.contentPillar.count({ where: { id: input.contentPillarId, workspaceId: ctx.workspace.id } }))) throw new UserError("Unknown pillar.");
    const item = await db.contentItem.create({
      data: {
        workspaceId: ctx.workspace.id,
        createdById: ctx.user.id,
        title: input.title,
        socialAccountId: input.socialAccountId ?? null,
        contentPillarId: input.contentPillarId ?? null,
        format: input.format,
        goal: input.goal,
        hook: input.hook,
        cta: input.cta,
        status: "idea",
        scheduledAt: input.plannedFor ?? null,
      },
    });
    await activity(item.id, ctx.user.id, "created", "Added as an idea.");
    revalidateContent();
    return { ok: true, data: { id: item.id }, message: "Idea added." };
  },
);

/** Sets the planned date of an unscheduled post (calendar planning). Scheduled posts use scheduleContent. */
export const setPlannedDate = workspaceAction(
  "content.create",
  z.object({ id: z.string().uuid(), date: z.coerce.date().nullable() }),
  async ({ id, date }, ctx) => {
    const item = await getItem(ctx, id);
    if (!["idea", "draft", "review", "approved", "cancelled", "failed"].includes(item.status)) throw new UserError("Use reschedule for scheduled posts.");
    await db.contentItem.update({ where: { id }, data: { scheduledAt: date } });
    revalidateContent(id);
    return { ok: true, message: date ? "Planned date updated." : "Planned date cleared." };
  },
);

/**
 * Turns repeating on or off for a post. Copies are drafts on the calendar, created up to 14 days
 * ahead in the post's zone; turning it off keeps copies already made (they're drafts, so nothing
 * publishes on its own). The end date is a date ("YYYY-MM-DD"), not a moment, so no zone shifts it:
 * copies run to the end of that day in the post's zone.
 */
export const setRecurrence = workspaceAction(
  "content.create",
  z.object({
    id: z.string().uuid(),
    recurrence: z.enum(["weekly", "monthly"]).nullable(),
    until: z.string().refine(isDateKey, "Pick an end date").nullable().optional(),
  }),
  async ({ id, recurrence, until }, ctx) => {
    await assertCan(ctx.workspace.id, { write: true });
    const item = await getItem(ctx, id);
    if (item.recurrenceSourceId) throw new UserError("This is a copy of a recurring post. Change the repeat on the original post.");
    if (item.status === "cancelled") throw new UserError("Cancelled posts can't repeat.");
    if (recurrence && !item.scheduledAt) throw new UserError("Pick a date for this post first, then set it to repeat.");
    const zone = postZone(item.socialAccount, ctx.workspace.timezone);
    const end = recurrence ? (until ?? null) : null;
    // Dates compare as dates: the post's own date counts in its zone, the end date as picked.
    if (end && item.scheduledAt && end < dayKey(item.scheduledAt, zone)) throw new UserError("The end date can't be before the post's date.");
    await db.contentItem.update({ where: { id }, data: { recurrence, recurrenceUntil: end ? dateAtNoonUtc(end) : null } });
    await activity(id, ctx.user.id, "recurrence", describeRecurrence(recurrence, { base: item.scheduledAt, until: end, timeZone: zone }) ?? "Stopped repeating.");
    const { recurringDraftsCreated } = recurrence ? await runRecurringPosts(new Date(), { sourceId: id }) : { recurringDraftsCreated: 0 };
    revalidateContent(id);
    const made = recurringDraftsCreated ? ` ${recurringDraftsCreated} upcoming cop${recurringDraftsCreated === 1 ? "y is" : "ies are"} on the calendar as drafts.` : "";
    return {
      ok: true,
      data: { created: recurringDraftsCreated },
      message: recurrence ? `Set to repeat ${recurrence === "weekly" ? "every week" : "every month"}.${made}` : "Stopped repeating. Copies already created stay as drafts.",
    };
  },
);
