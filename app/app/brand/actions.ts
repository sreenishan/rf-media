"use server";

import { revalidatePath } from "next/cache";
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
