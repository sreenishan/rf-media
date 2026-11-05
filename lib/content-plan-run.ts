import "server-only";
import { db } from "@/lib/db";
import { toJson } from "@/lib/json";
import { UserError } from "@/lib/action";
import { loadBrandContext } from "@/lib/brand-context";
import { generateContent } from "@/lib/ai/generate";
import { reviewContent } from "@/lib/ai/review";
import { assertCan, recordUsage } from "@/lib/billing/entitlements";
import { PublishError } from "@/lib/integrations/adapters";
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
    await assertCan(item.workspaceId, { meter: "ai_generation", write: true });
  } catch (err) {
    // Quota or billing: retrying won't help until someone acts, so stop and say why.
    if (err instanceof UserError) throw new PublishError(err.message, false);
    throw err;
  }

  const brand = await loadBrandContext(item.workspaceId);
  const pillar = item.contentPillarId ? await db.contentPillar.findUnique({ where: { id: item.contentPillarId } }) : null;
  const platform = item.socialAccount.platform;
  const topic = [item.title, entry?.angle].filter(Boolean).join(". ").slice(0, 500);
  const gen = await generateContent(
    {
      platform: platform as never,
      socialAccountId: item.socialAccount.id,
      format: item.format as never,
      goal: settings.goal,
      pillarId: item.contentPillarId,
      topic,
      tone: settings.tone,
      language: settings.language,
      length: settings.length,
      cta: settings.cta,
      include: "",
      exclude: "",
    },
    brand,
    pillar?.name ?? null,
  );
  const c = gen.content;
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
  await recordUsage(item.workspaceId, plan.createdById, "ai_generation", { provider: gen.provider, model: gen.model, promptVersion: gen.promptVersion, contentPlanId: plan.id });
  return "drafted";
}

/** Shows the reason on the placeholder; after the last attempt it stays an idea the team can retry. */
export async function onPlanDraftFailure(contentId: string, message: string, willRetry: boolean) {
  await db.contentItem.updateMany({
    where: { id: contentId, status: "idea" },
    data: { lastError: willRetry ? `${message} Retrying automatically.` : message },
  });
}
