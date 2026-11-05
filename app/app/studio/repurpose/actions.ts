"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { stringList, toJson } from "@/lib/json";
import { generateContent } from "@/lib/ai/generate";
import { reviewContent, validateForPlatform } from "@/lib/ai/review";
import { aiLimit, assertCan, recordUsage, usageThisMonth } from "@/lib/billing/entitlements";
import { getPlatform } from "@/lib/platforms";
import { MAX_SOURCE_CHARS, MAX_TARGETS, MIN_SOURCE_CHARS, repurposeFormat, repurposeTitle, repurposeTopic } from "@/lib/repurpose";

const repurposeSchema = z.object({
  source: z
    .string()
    .trim()
    .min(MIN_SOURCE_CHARS, `Paste at least ${MIN_SOURCE_CHARS} characters, e.g. a blog post or video script.`)
    .max(MAX_SOURCE_CHARS, `Keep it under ${MAX_SOURCE_CHARS.toLocaleString("en-IN")} characters. Paste the most relevant part.`),
  accountIds: z.array(z.string().uuid()).min(1, "Choose at least one account.").max(MAX_TARGETS, `Choose up to ${MAX_TARGETS} accounts.`),
  angle: z.string().trim().max(300).default(""),
  goal: z.string().min(1).max(40).default("engagement"),
  tone: z.string().min(1).max(40).default("friendly"),
  language: z.string().min(1).max(40).default("English"),
  pillarId: z.string().uuid().nullable().optional(),
  campaignId: z.string().uuid().nullable().optional(),
});

export type RepurposeResult = {
  accountId: string;
  platform: string;
  accountName: string;
  ok: boolean;
  id?: string;
  error?: string;
  flags: number;
  issues: string[];
};

/** Creates one AI draft per chosen account from the same source material. Nothing is scheduled. */
export const repurposeContent = workspaceAction("content.create", repurposeSchema, async (input, ctx) => {
  const ws = ctx.workspace.id;
  const ent = await assertCan(ws, { meter: "ai_generation", write: true });
  const accounts = await db.socialAccount.findMany({ where: { id: { in: input.accountIds }, workspaceId: ws, connectionStatus: { not: "disconnected" } } });
  if (accounts.length !== new Set(input.accountIds).size) throw new UserError("Choose accounts from this workspace.");
  // Every draft is one AI generation, so check there's room for all of them before starting.
  const used = await usageThisMonth(ws, "ai_generation");
  const limit = aiLimit(ent.plan);
  if (used + accounts.length > limit) {
    throw new UserError(`This needs ${accounts.length} AI generations and you have ${Math.max(0, limit - used)} left this month.`);
  }
  if (input.pillarId && !(await db.contentPillar.count({ where: { id: input.pillarId, workspaceId: ws } }))) throw new UserError("That content pillar doesn't exist.");
  if (input.campaignId && !(await db.campaign.count({ where: { id: input.campaignId, workspaceId: ws } }))) throw new UserError("That campaign doesn't exist.");

  const b = await db.brandProfile.findUnique({ where: { workspaceId: ws } });
  const brand = {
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
  const pillar = input.pillarId ? await db.contentPillar.findUnique({ where: { id: input.pillarId } }) : null;
  const title = repurposeTitle(input.source);

  const results = await Promise.all(
    accounts.map(async (account): Promise<RepurposeResult> => {
      const platform = getPlatform(account.platform).id;
      const format = repurposeFormat(platform);
      const base = { accountId: account.id, platform, accountName: account.displayName, flags: 0, issues: [] as string[] };
      try {
        const gen = await generateContent(
          {
            platform,
            socialAccountId: account.id,
            format,
            goal: input.goal,
            pillarId: input.pillarId ?? null,
            topic: repurposeTopic(input.angle, platform),
            tone: input.tone,
            language: input.language,
            length: "medium",
            cta: "",
            include: "",
            exclude: "",
            source: input.source,
          },
          brand,
          pillar?.name ?? null,
        );
        const c = gen.content;
        const flags = [...new Set([...c.reviewFlags, ...reviewContent({ platform, format, ...c }, brand)])];
        // Keep only characters the editor accepts in a hashtag, so the draft can be saved again unchanged.
        const hashtags = c.hashtags.map((h) => h.replace(/[^\p{L}\p{M}\p{N}_]/gu, "")).filter(Boolean);
        const item = await db.contentItem.create({
          data: {
            workspaceId: ws,
            createdById: ctx.user.id,
            socialAccountId: account.id,
            campaignId: input.campaignId ?? null,
            contentPillarId: input.pillarId ?? null,
            title,
            goal: input.goal,
            format,
            hook: c.hook,
            caption: c.caption,
            script: c.script,
            cta: c.cta,
            hashtags: toJson(hashtags),
            altText: c.altText,
            mediaAssetIds: toJson([]),
            reviewFlags: toJson(flags),
            aiAssisted: true,
            status: "draft",
          },
        });
        await db.contentActivity.create({ data: { contentItemId: item.id, actorUserId: ctx.user.id, action: "created", note: "Repurposed from source material with AI assistance." } });
        await db.contentVersion.create({
          data: {
            contentItemId: item.id,
            versionNumber: 1,
            createdById: ctx.user.id,
            snapshot: toJson({ title, hook: c.hook, caption: c.caption, script: c.script, cta: c.cta, hashtags, altText: c.altText, format }),
          },
        });
        await recordUsage(ws, ctx.user.id, "ai_generation", { provider: gen.provider, model: gen.model, promptVersion: gen.promptVersion, repurpose: true });
        const issues = validateForPlatform({ platform, format, hook: c.hook, caption: c.caption, cta: c.cta, hashtags, mediaCount: 0 }).map((v) => v.message);
        return { ...base, ok: true, id: item.id, flags: flags.length, issues };
      } catch (err) {
        const message = err instanceof UserError ? err.message : "The AI service had a problem with this one. Try again.";
        if (!(err instanceof UserError)) console.error("[repurpose] draft failed", platform, err instanceof Error ? err.message : err);
        return { ...base, ok: false, error: message };
      }
    }),
  );

  revalidatePath("/app", "layout");
  const made = results.filter((r) => r.ok).length;
  return {
    ok: true,
    data: { results },
    message: made === results.length ? `Created ${made} draft${made === 1 ? "" : "s"}.` : `Created ${made} of ${results.length} drafts.`,
  };
});
