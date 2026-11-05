"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { MAX_VOICE_EXAMPLES } from "@/lib/voice";
import { db } from "@/lib/db";
import { workspaceAction } from "@/lib/action";
import { brandSchema } from "@/lib/validation";
import { toJson } from "@/lib/json";
import { logAudit } from "@/lib/activity";

export const saveBrandProfile = workspaceAction("brand.edit", brandSchema, async (d, ctx) => {
  const data = {
    businessName: d.businessName,
    category: d.category,
    website: d.website,
    location: d.location,
    audienceDescription: d.audienceDescription,
    goals: toJson(d.goals),
    tone: d.tone,
    languages: toJson(d.languages),
    productsServices: toJson(d.productsServices),
    differentiators: d.differentiators,
    offers: d.offers,
    ctaPreferences: toJson(d.ctaPreferences),
    avoidTerms: toJson(d.avoidTerms),
    complianceNotes: d.complianceNotes,
    brandColors: toJson(d.brandColors),
  };
  await db.brandProfile.upsert({ where: { workspaceId: ctx.workspace.id }, create: { ...data, workspaceId: ctx.workspace.id }, update: data });
  await logAudit(ctx.workspace.id, ctx.user.id, "brand_profile.updated", "brand_profile", ctx.workspace.id);
  revalidatePath("/app", "layout");
  return { ok: true, message: "Brand profile saved." };
});

// Module-level schema (inline functions in an exported action's arguments would become server actions).
const voiceSchema = z.object({
  examples: z
    .array(z.string().trim().min(20, "Each example needs at least 20 characters").max(1000, "Keep each example under 1,000 characters"))
    .max(MAX_VOICE_EXAMPLES, `Choose up to ${MAX_VOICE_EXAMPLES} examples`),
});

/** Saves the captions the AI imitates for style. Only style is used, never their facts. */
export const saveVoiceExamples = workspaceAction("brand.edit", voiceSchema, async ({ examples }, ctx) => {
  const unique = [...new Set(examples)];
  await db.brandProfile.upsert({
    where: { workspaceId: ctx.workspace.id },
    create: { workspaceId: ctx.workspace.id, businessName: ctx.workspace.name, voiceExamples: toJson(unique) },
    update: { voiceExamples: toJson(unique) },
  });
  await logAudit(ctx.workspace.id, ctx.user.id, "brand_profile.voice_examples", "brand_profile", ctx.workspace.id, { count: unique.length });
  revalidatePath("/app/brand");
  return { ok: true, message: unique.length ? `Saved ${unique.length} voice example${unique.length === 1 ? "" : "s"}` : "Voice examples cleared" };
});
