import "server-only";
import { z } from "zod/v4";
import { db } from "@/lib/db";
import { notify } from "@/lib/activity";
import { stringList, toJson } from "@/lib/json";
import { UserError } from "@/lib/action";
import { loadBrandContext } from "@/lib/brand-context";
import { assertCan, recordUsage } from "@/lib/billing/entitlements";
import { structuredCall } from "@/lib/ai/structured";
import { AiBusyError, buildUserPrompt, flagUnsupportedClaims, type BrandContext, type Generated } from "@/lib/ai/generate";
import { currentFlags, findPlaceholder, reviewContent } from "@/lib/ai/review";
import { SLIDES_SYSTEM, buildSlidesPrompt, slidesSchema, toEditorSlides } from "@/lib/ai/slides";
import { parsePlanSettings } from "@/lib/content-plan";
import { scheduleAt } from "@/lib/content-schedule";
import { addLocalDays, formatWithZone, postZone } from "@/lib/time";
import { enqueue, JobDeferred } from "@/lib/jobs/queue";
import { isVideoFormat } from "@/lib/platforms";
import { fallbackScenes, PLAN_VIDEO_SCENES, PLAN_VIDEO_SECONDS, planVideoTopic } from "@/lib/plan-video";
import { flaggedPhrases, removeUnsupported } from "@/lib/post-cleanup";
import { saveDesignPhotos, saveDesignVideo, workspaceBrandMark } from "@/lib/design-photo";
import { designProblems } from "@/lib/design/slides";
import type { Design, DesignMode, StyleId } from "@/lib/design/types";
import type { GenerateInput } from "@/lib/validation";

/**
 * Fully automatic mode, for every content-plan post once its draft is written: fix what the AI flagged,
 * give the post a branded photo (or, for Reels and videos, a short video made on the server) when it has
 * no media, and schedule it at its planned time. A post that still can't go out on its own is skipped,
 * with the reason. Runs as the "automate_plan_post" job; videos are drawn by the "render_plan_video" job.
 */

/**
 * The looks automatic photos and videos rotate through, so an account's grid doesn't repeat one design.
 * Order matters: neighbours differ in colour and mood.
 */
export const AUTO_STYLES: StyleId[] = ["neon", "mint", "poster", "notebook", "chat", "blueprint", "app"];

/** Pure: the style for an account's nth automatic post. Accounts start at different points, so posts on the same day differ. */
export function autoStyle(accountId: string, position: number): StyleId {
  let h = 0;
  for (const ch of accountId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AUTO_STYLES[(h + position) % AUTO_STYLES.length]!;
}

/** This post's style: its place among the account's plan posts in date order, so neighbours never match. */
async function styleFor(item: { id: string; socialAccountId: string | null; scheduledAt: Date | null; createdAt: Date }): Promise<StyleId> {
  if (!item.socialAccountId) return AUTO_STYLES[0]!;
  const before = await db.contentItem.count({
    where: {
      socialAccountId: item.socialAccountId,
      contentPlanId: { not: null },
      id: { not: item.id },
      ...(item.scheduledAt ? { scheduledAt: { lt: item.scheduledAt } } : { createdAt: { lt: item.createdAt } }),
    },
  });
  return autoStyle(item.socialAccountId, before);
}

export const automationJobKey = (contentId: string, stage = "run") => `plan-auto:${contentId}:${stage}`;

const fixSchema = z.object({ hook: z.string(), caption: z.string(), cta: z.string() });

const FIX_SYSTEM = `You edit a small business's social media post so that everything in it is true and supported by the brand profile.
- Remove or rewrite every statement listed under "Problems", and every [placeholder] in square brackets.
- Never add facts: no prices, discounts, free offers, dates, deadlines, results, statistics, customer names, stories or quotes that aren't in the brand profile.
- Keep the language, tone, emojis and roughly the same length. Keep everything that has no problem.
- Return the full edited hook, caption and call to action.`;

function brandLines(brand: BrandContext): string {
  return [
    `Business: ${brand.businessName || "(not set)"}${brand.category ? `, ${brand.category}` : ""}`,
    brand.productsServices.length ? `Products/services: ${brand.productsServices.join("; ")}` : "",
    brand.differentiators && `What makes it different: ${brand.differentiators}`,
    brand.offers && `Current offers: ${brand.offers}`,
    brand.ctaPreferences.length ? `Preferred calls to action: ${brand.ctaPreferences.join("; ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

type Post = { title: string; hook: string; caption: string; cta: string; script: string; altText: string; hashtags: string[]; format: string };

/**
 * May the workspace spend an AI generation now? Quota and billing problems mean "no", never an error.
 * The fix and the photo are optional (each has a fallback without AI), so they only use generations
 * that no plan draft has set aside: a plan's later posts are never left unwritten because of them.
 */
async function aiAllowed(workspaceId: string): Promise<boolean> {
  return assertCan(workspaceId, { meter: "ai_generation" }).then(
    () => true,
    (err) => {
      if (err instanceof UserError) return false;
      throw err;
    },
  );
}

/** The claim check's source text: the brand profile and the plan's own notes (as when the draft was written). */
function claimSource(input: GenerateInput, brand: BrandContext, notes: string, cta: string) {
  return [buildUserPrompt({ ...input, topic: "" }, brand, null, { forClaimCheck: true }), notes, cta].join("\n");
}

function recheck(post: Post, platform: string, brand: BrandContext, source: string): string[] {
  const generated = { hook: post.hook, caption: post.caption, script: post.script, cta: post.cta, hashtags: post.hashtags, altText: post.altText, reviewFlags: [] } as unknown as Generated;
  const claims = flagUnsupportedClaims(generated, source).reviewFlags;
  const local = reviewContent({ platform, format: post.format, hook: post.hook, caption: post.caption, cta: post.cta, hashtags: post.hashtags }, brand);
  return [...new Set([...claims, ...local])];
}

export async function automatePlanPost(contentId: string, now = new Date()): Promise<string> {
  const item = await db.contentItem.findUnique({ where: { id: contentId }, include: { socialAccount: true } });
  if (!item?.contentPlanId || !item.socialAccount) return "skipped: not a plan post";
  if (item.status !== "draft") return `skipped: status ${item.status}`;
  const plan = await db.contentPlan.findUnique({ where: { id: item.contentPlanId } });
  if (!plan) return "skipped: plan removed";
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: item.workspaceId }, select: { id: true, automationMode: true, requireApproval: true, timezone: true } });
  if (ws.automationMode !== "automatic" || ws.requireApproval) return "skipped: not in fully automatic mode";
  const settings = parsePlanSettings(plan.settings);
  const platform = item.socialAccount.platform;
  const brand = await loadBrandContext(item.workspaceId);
  const input = {
    platform, socialAccountId: item.socialAccount.id, format: item.format, goal: settings.goal, pillarId: item.contentPillarId, topic: "",
    tone: settings.tone, language: settings.language, length: settings.length, cta: settings.cta, include: "", exclude: "",
  } as GenerateInput;
  const source = claimSource(input, brand, settings.notes, settings.cta);
  const notes: string[] = [];

  let post: Post = {
    title: item.title, hook: item.hook, caption: item.caption, cta: item.cta, script: item.script, altText: item.altText,
    hashtags: stringList(item.hashtags), format: item.format,
  };
  const text = (p: Post) => [p.title, p.hook, p.caption, p.cta, p.script, p.altText, p.hashtags.join(" ")].join("\n");
  let flags = currentFlags(stringList(item.reviewFlags), text(post));

  // 1. Fix what the AI flagged: an AI rewrite first, then remove any sentence still holding a problem.
  if (flags.length || findPlaceholder(post)) {
    if (await aiAllowed(item.workspaceId)) {
      try {
        const res = await structuredCall(
          fixSchema,
          FIX_SYSTEM,
          [`<brand>`, brandLines(brand), `</brand>`, ``, `Problems:`, ...flags.map((f) => `- ${f}`), `- Any [placeholder] in square brackets`, ``, `Post:`, `Hook: ${post.hook}`, `Caption: ${post.caption}`, `Call to action: ${post.cta}`].join("\n"),
          { maxTokens: 1500, timeoutMs: 40_000, label: "plan-fix" },
        );
        // Every answer is counted, even one with an empty caption that isn't used: the call was made.
        if (res) await recordUsage(item.workspaceId, plan.createdById, "ai_generation", { provider: res.provider, model: res.model, kind: "plan_fix", contentPlanId: plan.id });
        if (res && res.data.caption.trim()) {
          post = { ...post, hook: res.data.hook.trim(), caption: res.data.caption.trim(), cta: res.data.cta.trim() };
        }
      } catch (err) {
        if (err instanceof AiBusyError) throw new JobDeferred("The AI service is busy, so this post's automatic fix is waiting its turn.", 60_000);
        throw err;
      }
    }
    const phrases = flaggedPhrases([...flags, ...recheck(post, platform, brand, source)]);
    post = { ...post, hook: removeUnsupported(post.hook, phrases), caption: removeUnsupported(post.caption, phrases), cta: removeUnsupported(post.cta, phrases), script: removeUnsupported(post.script, phrases) };
    flags = recheck(post, platform, brand, source);
    notes.push("Removed claims the AI couldn't confirm.");
  }

  // 2. Media: a short video for Reels and videos (drawn by its own job), a branded photo for the rest.
  let mediaIds = stringList(item.mediaAssetIds);
  let altText = post.altText;
  if (!mediaIds.length && post.caption.trim() && isVideoFormat(post.format)) {
    const slides = await designWords(item.workspaceId, plan.createdById, plan.id, post, brand, settings.language, "video", PLAN_VIDEO_SCENES, source);
    const design: Design = { style: await styleFor(item), mode: "video", size: "story", slides, brand: await workspaceBrandMark(item.workspaceId) };
    if (!designProblems(design).length && slides.length >= 2) {
      if (!(await saveFields(item.id, post, flags, mediaIds, altText))) return "skipped: changed while automating";
      if (notes.length) await db.contentActivity.create({ data: { contentItemId: item.id, action: "edited", note: `Automatic mode: ${notes.join(" ")}`.slice(0, 1000) } });
      await enqueue("render_plan_video", automationJobKey(item.id, "video"), { contentId: item.id, design }, { workspaceId: item.workspaceId, maxAttempts: 3, rearm: true });
      return "making a video";
    }
    post = { ...post, format: "post", script: "" };
    notes.push("Its words didn't fit a video, so it's posted as a photo.");
  }
  if (!mediaIds.length && post.caption.trim()) {
    const mode: DesignMode = post.format === "carousel" ? "carousel" : "single";
    const count = mode === "carousel" ? 5 : 1;
    const slides = await designWords(item.workspaceId, plan.createdById, plan.id, post, brand, settings.language, mode, count, source);
    const design: Design = { style: await styleFor(item), mode, size: post.format === "story" ? "story" : "portrait", slides, brand: await workspaceBrandMark(item.workspaceId) };
    if (designProblems(design).length) return held(item.id, "The photo for this post couldn't be made from its text.");
    const saved = await saveDesignPhotos(item.workspaceId, plan.createdById, design);
    mediaIds = saved.ids;
    altText = altText || saved.altText;
    notes.push(mode === "carousel" ? "Made a carousel for it." : "Made a photo for it.");
  }
  const changed = await saveFields(item.id, post, flags, mediaIds, altText);
  if (!changed) return "skipped: changed while automating";
  if (notes.length) await db.contentActivity.create({ data: { contentItemId: item.id, action: "edited", note: `Automatic mode: ${notes.join(" ")}`.slice(0, 1000) } });

  // 3. Schedule it at its planned time, with the same checks as scheduling by hand.
  if (flags.length) return held(item.id, `It still has ${flags.length} item${flags.length === 1 ? "" : "s"} to check after the automatic fix.`);
  // The post's own zone: a move keeps its local time for the account's audience, and the note says which zone.
  const tz = postZone(item.socialAccount, ws.timezone);
  const when = await nextFreeTime(item.socialAccountId, item.id, item.scheduledAt, tz, now);
  if (!when) return held(item.id, "Its planned time has passed and no free time was found in the next two weeks.");
  const moved = !item.scheduledAt || when.getTime() !== item.scheduledAt.getTime();
  const late = !item.scheduledAt || item.scheduledAt.getTime() < now.getTime() + 5 * 60_000;
  const member = await db.workspaceMember.findFirst({ where: { workspaceId: ws.id, userId: plan.createdById, status: "active" }, include: { user: { select: { id: true, emailVerifiedAt: true } } } });
  if (!member) return held(item.id, "The person who set up this plan is no longer in the workspace.");
  try {
    const note = moved
      ? `Scheduled automatically (fully automatic mode). ${late ? "Its planned time had passed" : "Another post was already scheduled close to its planned time"}, so it goes out ${formatWithZone(when, tz)} instead.`
      : "Scheduled automatically (fully automatic mode)";
    await scheduleAt({ user: member.user, workspace: ws }, item.id, when, { note });
    return "scheduled";
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    return held(item.id, err.message);
  }
}

/** How soon a late post may go out, and how far apart two posts on one account are kept. */
const LATE_LEAD_MS = 30 * 60_000;
export const SPACING_MS = 3 * 3600_000;
const DAY_MS = 86_400_000;

/**
 * When the post goes out: its planned time when that is still ahead and at least 3 hours from the
 * account's other scheduled posts; otherwise the same time of day on the next day that is at least
 * 30 minutes away and 3 hours from the account's other posts. A late post also keeps clear of the
 * times other unfinished posts are planned for, so it never takes a slot another post is waiting for.
 * Looks two weeks ahead at most.
 *
 * "The same time of day" is the planned local time in `timeZone`, the post's zone (postZone), on each
 * following local date: never a 24-hour step, which would put it an hour off after a clock change.
 */
export async function nextFreeTime(accountId: string | null, contentId: string, planned: Date | null, timeZone: string, now = new Date()): Promise<Date | null> {
  const earliest = now.getTime() + LATE_LEAD_MS;
  const onTime = !!planned && planned.getTime() >= now.getTime() + 5 * 60_000;
  const base = planned ?? new Date(earliest);
  const candidate = (days: number) => (days === 0 ? base : addLocalDays(base, days, timeZone));
  let first = 0;
  if (!onTime && planned) {
    // Start a day or two short of the first time far enough ahead (local days aren't all 24 hours), then step to it.
    first = Math.max(0, Math.floor((earliest - planned.getTime()) / DAY_MS) - 1);
    while (candidate(first).getTime() < earliest) first++;
  }
  const start = candidate(first);
  const others = await db.contentItem.findMany({
    where: {
      socialAccountId: accountId,
      id: { not: contentId },
      status: { in: onTime ? ["scheduled", "publishing"] : ["scheduled", "publishing", "draft", "review", "approved"] },
      // A span of time that covers the 14 candidates and the spacing either side, whatever the clock changes.
      scheduledAt: { gte: new Date(start.getTime() - SPACING_MS), lte: new Date(start.getTime() + 15 * DAY_MS) },
    },
    select: { scheduledAt: true },
  });
  for (let day = first; day < first + 14; day++) {
    const t = candidate(day);
    if (!others.some((o) => Math.abs(o.scheduledAt!.getTime() - t.getTime()) < SPACING_MS)) return t;
  }
  return null;
}

/**
 * Draws a plan post's video on the server, saves it to the media library and puts it on the post, then
 * finishes the post (schedules it). The "render_plan_video" job: one per scheduler run, as it's slow.
 */
export async function renderPlanVideo(contentId: string, design: Design): Promise<string> {
  const item = await db.contentItem.findUnique({ where: { id: contentId }, select: { id: true, workspaceId: true, status: true, format: true, mediaAssetIds: true, altText: true, contentPlanId: true } });
  if (!item?.contentPlanId || item.status !== "draft") return `skipped: status ${item?.status ?? "removed"}`;
  if (!isVideoFormat(item.format) || stringList(item.mediaAssetIds).length) return automatePlanPost(contentId);
  const plan = await db.contentPlan.findUnique({ where: { id: item.contentPlanId }, select: { createdById: true } });
  if (!plan) return "skipped: plan removed";
  const saved = await saveDesignVideo(item.workspaceId, plan.createdById, design, PLAN_VIDEO_SECONDS);
  const res = await db.contentItem.updateMany({
    where: { id: contentId, status: "draft", mediaAssetIds: item.mediaAssetIds },
    data: { mediaAssetIds: toJson([saved.id]), altText: item.altText || saved.altText },
  });
  if (!res.count) return "skipped: changed while making the video";
  await db.contentActivity.create({ data: { contentItemId: contentId, action: "edited", note: `Automatic mode: Made a ${Math.round(saved.seconds)}-second video for it.` } });
  return automatePlanPost(contentId);
}

/** The video couldn't be made: the post goes out as a photo instead of being skipped. */
export async function onVideoFailure(contentId: string, message: string) {
  const res = await db.contentItem.updateMany({ where: { id: contentId, status: "draft", format: { in: ["reel", "video"] }, mediaAssetIds: "[]" }, data: { format: "post", script: "" } });
  if (!res.count) return;
  await db.contentActivity.create({ data: { contentItemId: contentId, action: "edited", note: `Automatic mode: The video couldn't be made (${message}), so it's posted as a photo.`.slice(0, 1000) } });
  const item = await db.contentItem.findUniqueOrThrow({ where: { id: contentId }, select: { workspaceId: true } });
  await enqueue("automate_plan_post", automationJobKey(contentId, "photo-instead"), { contentId }, { workspaceId: item.workspaceId, maxAttempts: 3 });
}

/** The words for an automatic photo: AI slides from the post, or the post's own sentences when they'd add a claim. */
async function designWords(workspaceId: string, userId: string, planId: string, post: Post, brand: BrandContext, language: string, mode: DesignMode, count: number, source: string) {
  const own = { title: post.title, hook: post.hook, caption: post.caption, cta: post.cta };
  const fallback = () => {
    const scenes = fallbackScenes(own);
    return mode === "single" ? [{ ...scenes[0]!, kind: "cover" as const }] : scenes.slice(0, count);
  };
  if (!(await aiAllowed(workspaceId))) return fallback();
  const res = await structuredCall(slidesSchema, SLIDES_SYSTEM, buildSlidesPrompt(brand, { topic: planVideoTopic(own), mode, count, language }), { maxTokens: 2000, timeoutMs: 40_000, label: "plan-photo" }).catch((err) => {
    if (err instanceof AiBusyError) throw new JobDeferred("The AI service is busy, so this post's photo is waiting its turn.", 60_000);
    throw err;
  });
  if (!res) return fallback();
  await recordUsage(workspaceId, userId, "ai_generation", { provider: res.provider, model: res.model, kind: "plan_photo", contentPlanId: planId });
  const slides = toEditorSlides(res.data, mode, count);
  // The photo may only say what the post says: a slide that adds an offer or result falls back to the post's words.
  const words = slides.map((s) => [s.kicker, s.title, s.sub, ...s.items.map((i) => `${i.text} ${i.detail}`), ...s.tags].join(" ")).join("\n");
  const added = flagUnsupportedClaims({ hook: "", caption: words, script: "", cta: "", hashtags: [], altText: "", reviewFlags: [] } as unknown as Generated, [source, own.hook, own.caption, own.cta].join("\n")).reviewFlags;
  return slides.length && !added.length ? slides : fallback();
}

async function saveFields(id: string, post: Post, flags: string[], mediaIds: string[], altText: string) {
  const res = await db.contentItem.updateMany({
    where: { id, status: "draft" },
    data: { hook: post.hook, caption: post.caption, cta: post.cta, script: post.script, format: post.format, reviewFlags: toJson(flags), mediaAssetIds: toJson(mediaIds), altText },
  });
  return res.count === 1;
}

/**
 * Fully automatic mode has nothing to approve: a post that still can't go out is skipped (cancelled),
 * and owners and admins are told why. It stays in the calendar, where a person can reopen it.
 */
async function held(id: string, reason: string): Promise<string> {
  const item = await db.contentItem.findUnique({ where: { id }, select: { workspaceId: true, title: true } });
  const moved = await db.contentItem.updateMany({ where: { id, status: "draft" }, data: { status: "cancelled" } });
  if (moved.count && item) {
    await db.contentActivity.create({ data: { contentItemId: id, action: "edited", note: `Skipped: fully automatic mode couldn't finish it. ${reason}`.slice(0, 1000) } });
    await notify(item.workspaceId, { roles: ["owner", "admin"] }, {
      type: "automation",
      title: `Skipped a plan post: ${item.title || "Untitled"}`.slice(0, 200),
      body: reason.slice(0, 500),
      link: `/app/studio/${id}`,
    });
  }
  return "skipped";
}

/** The automatic finish failed for good: the post is skipped with the reason, instead of staying a draft unseen. */
export async function onAutomationFailure(contentId: string, message: string) {
  await held(contentId, `Something went wrong: ${message}`);
}
