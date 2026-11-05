"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import type { WorkspaceContext } from "@/lib/workspace";
import { contentSchema, generateSchema, scheduleSchema } from "@/lib/validation";
import { parseJson, stringList, toJson } from "@/lib/json";
import { generateContent } from "@/lib/ai/generate";
import { reviewContent, validateForPlatform } from "@/lib/ai/review";
import { assertCan, recordUsage, usageThisMonth, aiLimit } from "@/lib/billing/entitlements";
import { enqueue } from "@/lib/jobs/queue";
import { runDueJobs } from "@/lib/jobs/runner";
import { publishRoute } from "@/lib/integrations/adapters";
import { logAudit, notify } from "@/lib/activity";
import { statusMeta } from "@/lib/content";
import { runRecurringPosts } from "@/lib/recurrence-run";
import { describeRecurrence } from "@/lib/recurrence";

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

async function brandContext(workspaceId: string) {
  const b = await db.brandProfile.findUnique({ where: { workspaceId } });
  return {
    businessName: b?.businessName ?? "",
    category: b?.category ?? "",
    audienceDescription: b?.audienceDescription ?? "",
    location: b?.location ?? "",
    productsServices: stringList(b?.productsServices),
    differentiators: b?.differentiators ?? "",
    offers: b?.offers ?? "",
    ctaPreferences: stringList(b?.ctaPreferences),
    avoidTerms: stringList(b?.avoidTerms),
    complianceNotes: b?.complianceNotes ?? "",
    website: b?.website ?? "",
  };
}

async function activity(contentItemId: string, actorUserId: string, action: string, note = "") {
  await db.contentActivity.create({ data: { contentItemId, actorUserId, action, note } });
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
  const reviewFlags = [...new Set([...input.reviewFlags.filter((f) => !f.startsWith("Uses “")), ...autoFlags])];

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
    // Editing approved/scheduled content in an approval workspace sends it back for review.
    let statusPatch = {};
    if (ctx.workspace.requireApproval && ["approved", "scheduled"].includes(existing.status)) {
      statusPatch = { status: "draft", approvedById: null, approvedAt: null };
      message = "Saved. Because this workspace requires approval, the post went back to draft.";
    } else if (input.status && ["idea", "draft"].includes(existing.status)) {
      statusPatch = { status: input.status };
    }
    await db.contentItem.update({ where: { id }, data: { ...fields, ...statusPatch, aiAssisted: existing.aiAssisted || input.aiAssisted } });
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
  await db.contentItem.update({
    where: { id },
    data: {
      title: String(s.title ?? ""),
      hook: String(s.hook ?? ""),
      caption: String(s.caption ?? ""),
      script: String(s.script ?? ""),
      cta: String(s.cta ?? ""),
      hashtags: toJson(Array.isArray(s.hashtags) ? s.hashtags : []),
      altText: String(s.altText ?? ""),
    },
  });
  await activity(id, ctx.user.id, "edited", `Restored version ${versionNumber}.`);
  revalidateContent(id);
  return { ok: true, message: `Restored version ${versionNumber}.` };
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

async function assertSchedulable(ctx: WorkspaceContext, item: Awaited<ReturnType<typeof getItem>>) {
  if (!ctx.user.emailVerifiedAt) throw new UserError("Verify your email address before scheduling posts.");
  if (!item.socialAccount) throw new UserError("Choose a social account first.");
  if (["published", "publishing"].includes(item.status)) throw new UserError("This post has already been published.");
  if (ctx.workspace.requireApproval && !["approved", "scheduled", "failed"].includes(item.status)) {
    throw new UserError("This workspace requires approval before scheduling. Submit it for review first.");
  }
  if (item.status === "failed" && ctx.workspace.requireApproval && !item.approvedAt) throw new UserError("This post needs approval first.");
  const route = publishRoute(item.socialAccount, item.format);
  if (route.mode === "blocked") throw new UserError(route.reason);
  const errors = validateForPlatform({
    platform: item.socialAccount.platform,
    format: item.format,
    hook: item.hook,
    caption: item.caption,
    cta: item.cta,
    hashtags: stringList(item.hashtags),
    mediaCount: stringList(item.mediaAssetIds).length,
  }).filter((v) => v.level === "error");
  if (errors.length) throw new UserError(errors.map((e) => e.message).join(" "));
}

async function scheduleAt(ctx: WorkspaceContext, id: string, when: Date) {
  const item = await getItem(ctx, id);
  await assertSchedulable(ctx, item);
  const firstTime = item.status !== "scheduled";
  if (firstTime) await assertCan(ctx.workspace.id, { meter: "post_scheduled" });
  await db.contentItem.update({ where: { id }, data: { status: "scheduled", scheduledAt: when, lastError: null } });
  // Idempotency key includes the exact time: rescheduling creates a new job and the old one becomes a no-op.
  await enqueue("publish_content", `publish:${id}:${when.toISOString()}`, { contentId: id, scheduledAt: when.toISOString() }, { runAt: when, workspaceId: ctx.workspace.id, rearm: true });
  if (firstTime) await recordUsage(ctx.workspace.id, ctx.user.id, "post_scheduled", { contentId: id });
  await activity(id, ctx.user.id, firstTime ? "scheduled" : "rescheduled", when.toISOString());
  return item;
}

export const scheduleContent = workspaceAction("content.publish", scheduleSchema, async ({ id, scheduledAt }, ctx) => {
  if (scheduledAt.getTime() < Date.now() + 60_000) throw new UserError("Pick a time at least a minute from now, or use Publish now.");
  if (scheduledAt.getTime() > Date.now() + 365 * 86400_000) throw new UserError("You can schedule up to a year ahead.");
  await scheduleAt(ctx, id, scheduledAt);
  revalidateContent(id);
  return { ok: true, message: "Scheduled." };
});

export const publishNow = workspaceAction("content.publish", idSchema, async ({ id }, ctx) => {
  await scheduleAt(ctx, id, new Date());
  await runDueJobs(5);
  const item = await db.contentItem.findUnique({ where: { id } });
  revalidateContent(id);
  if (item?.status === "published") return { ok: true, message: "Published." };
  if (item?.publishMode === "reminder") return { ok: true, message: "Ready to post manually — copy the content and mark it published." };
  if (item?.status === "failed") throw new UserError(item.lastError ?? "Publishing failed.");
  return { ok: true, message: "Queued for publishing." };
});

export const unscheduleContent = workspaceAction("content.publish", idSchema, async ({ id }, ctx) => {
  const item = await getItem(ctx, id);
  if (item.status !== "scheduled") throw new UserError("This post isn't scheduled.");
  await db.contentItem.update({ where: { id }, data: { status: item.approvedAt ? "approved" : "draft", publishMode: "direct" } });
  await activity(id, ctx.user.id, "cancelled", "Removed from schedule.");
  revalidateContent(id);
  return { ok: true, message: "Removed from the schedule." };
});

export const retryPublish = workspaceAction("content.publish", idSchema, async ({ id }, ctx) => {
  const item = await getItem(ctx, id);
  if (item.status !== "failed") throw new UserError("Only failed posts can be retried.");
  if (item.platformPostId) throw new UserError("The platform already confirmed this post; it won't be sent again.");
  await scheduleAt(ctx, id, new Date());
  await runDueJobs(5);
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
    await db.contentItem.update({ where: { id }, data: { status: "published", publishedAt: new Date(), publishedUrl: url || null, publishMode: "reminder", lastError: null } });
    await activity(id, ctx.user.id, "published", "Marked as published manually (reminder workflow).");
    revalidateContent(id);
    return { ok: true, message: "Marked as published." };
  },
);

export const cancelContent = workspaceAction("content.create", idSchema, async ({ id }, ctx) => {
  const item = await getItem(ctx, id);
  if (["published", "publishing"].includes(item.status)) throw new UserError("Published posts can't be cancelled.");
  await db.contentItem.update({ where: { id }, data: { status: "cancelled", scheduledAt: null } });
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
 * ahead; turning it off keeps copies already made (they're drafts, so nothing publishes on its own).
 */
export const setRecurrence = workspaceAction(
  "content.create",
  z.object({ id: z.string().uuid(), recurrence: z.enum(["weekly", "monthly"]).nullable(), until: z.coerce.date().nullable().optional() }),
  async ({ id, recurrence, until }, ctx) => {
    await assertCan(ctx.workspace.id, { write: true });
    const item = await getItem(ctx, id);
    if (item.recurrenceSourceId) throw new UserError("This is a copy of a recurring post. Change the repeat on the original post.");
    if (item.status === "cancelled") throw new UserError("Cancelled posts can't repeat.");
    if (recurrence && !item.scheduledAt) throw new UserError("Pick a date for this post first, then set it to repeat.");
    if (recurrence && until && item.scheduledAt && until < item.scheduledAt) throw new UserError("The end date must be after the post's date.");
    await db.contentItem.update({ where: { id }, data: { recurrence, recurrenceUntil: recurrence ? (until ?? null) : null } });
    await activity(id, ctx.user.id, "recurrence", describeRecurrence(recurrence, until ?? null, ctx.workspace.timezone) ?? "Stopped repeating.");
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
