import "server-only";
import { db } from "@/lib/db";
import { notify } from "@/lib/activity";
import { toJson } from "@/lib/json";
import { UserError } from "@/lib/action";
import { loadBrandContext } from "@/lib/brand-context";
import { AiBusyError, buildUserPrompt, flagUnsupportedClaims, generateContent } from "@/lib/ai/generate";
import { reviewContent } from "@/lib/ai/review";
import { assertCan, recordUsage } from "@/lib/billing/entitlements";
import { PublishError } from "@/lib/integrations/adapters";
import { JobDeferred } from "@/lib/jobs/queue";
import { afterPlanDraft } from "@/lib/automation";
import type { GenerateInput } from "@/lib/validation";
import { applyHashtagPref, parsePlanSettings } from "@/lib/content-plan";

/**
 * Background job: writes one content-plan post. The post exists as an "idea" placeholder on its
 * planned date; this fills it with an AI draft. Only placeholders are touched, so a post someone
 * already edited, or a job that runs twice, never overwrites anything.
 */
export async function draftPlanPost(contentId: string): Promise<string> {
  const item = await db.contentItem.findUnique({ where: { id: contentId }, include: { socialAccount: true } });
  if (!item || !item.contentPlanId) return "skipped: post removed";
  if (item.status !== "idea") return `skipped: status ${item.status}`;
  if (!item.socialAccount) throw new PublishError("This post has no social account.", false);
  const plan = await db.contentPlan.findUnique({ where: { id: item.contentPlanId } });
  if (!plan) return "skipped: plan removed";
  const settings = parsePlanSettings(plan.settings);
  const entry = settings.outline.find((o) => o.id === item.id);

  try {
    // Its generation was set aside when the plan was made, so only a used-up month stops it.
    await assertCan(item.workspaceId, { meter: "ai_generation", write: true, planDraft: true });
  } catch (err) {
    // Quota or billing: retrying won't help until someone acts, so stop and say why.
    if (err instanceof UserError) throw new PublishError(err.message, false);
    throw err;
  }

  const brand = await loadBrandContext(item.workspaceId);
  const pillar = item.contentPillarId ? await db.contentPillar.findUnique({ where: { id: item.contentPillarId } }) : null;
  const platform = item.socialAccount.platform;
  // The topic is a planning idea, not a fact: anything it implies (an offer, event, partnership, review)
  // must come from the brand profile, or appear as a [placeholder].
  const idea = [item.title, entry?.angle].filter(Boolean).join(". ").slice(0, 330);
  const topic = `${idea} (Planning idea only. If it mentions an offer, event, partnership, customer story or result that isn't in the brand profile, use a [placeholder] instead of stating it.)`;
  const input: GenerateInput = {
    platform: platform as GenerateInput["platform"],
    socialAccountId: item.socialAccount.id,
    format: item.format as GenerateInput["format"],
    goal: settings.goal,
    pillarId: item.contentPillarId,
    topic,
    tone: settings.tone,
    language: settings.language,
    length: settings.length,
    cta: settings.cta,
    include: "",
    exclude: "",
    notes: settings.notes.slice(0, 1000) || undefined,
  };
  let gen;
  try {
    gen = await generateContent(input, brand, pillar?.name ?? null);
  } catch (err) {
    if (err instanceof AiBusyError) throw new JobDeferred("The AI service is busy, so this draft is waiting its turn.", 60_000);
    throw err;
  }
  // Counted as soon as the AI answers: the call is spent even if the post changes while it's saved.
  await recordUsage(item.workspaceId, plan.createdById, "ai_generation", { provider: gen.provider, model: gen.model, promptVersion: gen.promptVersion, contentPlanId: plan.id });
  // Check claims against the brand profile alone, so nothing the topic implied counts as confirmed.
  const c = flagUnsupportedClaims(
    { ...gen.content, reviewFlags: [] },
    [buildUserPrompt({ ...input, topic: "" }, brand, pillar?.name ?? null, { forClaimCheck: true }), settings.notes, settings.cta].join("\n"),
  );
  c.reviewFlags = [...new Set([...gen.content.reviewFlags, ...c.reviewFlags])];
  const hashtags = applyHashtagPref(c.hashtags, settings.hashtags, platform);
  const flags = [...new Set([...c.reviewFlags, ...reviewContent({ platform, format: item.format, ...c, hashtags }, brand)])];
  const filled = await db.contentItem.updateMany({
    where: { id: item.id, status: "idea" },
    data: {
      hook: c.hook,
      caption: c.caption,
      script: c.script,
      cta: c.cta,
      hashtags: toJson(hashtags),
      altText: c.altText,
      reviewFlags: toJson(flags),
      aiAssisted: true,
      status: "draft",
      lastError: null,
    },
  });
  if (filled.count !== 1) return "skipped: changed while drafting";
  await db.contentVersion.create({
    data: {
      contentItemId: item.id,
      versionNumber: 1,
      createdById: plan.createdById,
      snapshot: toJson({ title: item.title, hook: c.hook, caption: c.caption, script: c.script, cta: c.cta, hashtags, altText: c.altText, format: item.format }),
    },
  });
  await db.contentActivity.create({
    data: { contentItemId: item.id, action: "created", note: `Drafted with AI for the plan “${plan.name}”.${c.rationale ? ` Why: ${c.rationale}` : ""}`.slice(0, 1000) },
  });
  // Plans created by auto-continue: send for approval, or schedule in fully automatic mode.
  const next = await afterPlanDraft(item.id);
  return next === "manual" ? "drafted" : `drafted, ${next === "automating" ? "finishing automatically" : "sent for approval"}`;
}

const RETRYING = "Retrying automatically.";

/**
 * Shows the reason on the placeholder; after the last attempt it stays an idea the team can retry.
 * The first post of a plan to stop for good also tells owners and admins why, so a plan running on its
 * own (fully automatic mode, auto-continue) never has posts quietly stuck as ideas.
 */
export async function onPlanDraftFailure(contentId: string, message: string, willRetry: boolean) {
  const res = await db.contentItem.updateMany({
    where: { id: contentId, status: "idea" },
    data: { lastError: willRetry ? `${message} ${RETRYING}` : message },
  });
  if (willRetry || !res.count) return;
  const item = await db.contentItem.findUnique({ where: { id: contentId }, select: { workspaceId: true, contentPlanId: true } });
  if (!item?.contentPlanId) return;
  const alreadyStopped = await db.contentItem.count({
    where: { contentPlanId: item.contentPlanId, id: { not: contentId }, status: "idea", lastError: { not: null }, NOT: { lastError: { endsWith: RETRYING } } },
  });
  if (alreadyStopped) return;
  const plan = await db.contentPlan.findUnique({ where: { id: item.contentPlanId }, select: { id: true, name: true, createdById: true } });
  if (!plan) return;
  await notify(item.workspaceId, { userIds: [plan.createdById], roles: ["owner", "admin"] }, {
    type: "automation",
    title: `Some posts in “${plan.name}” couldn't be written`.slice(0, 200),
    body: `${message} They're kept as ideas on their dates: retry them from the plan once this is sorted out.`.slice(0, 500),
    link: `/app/studio/plan/${plan.id}`,
  });
}
