"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { UserError, workspaceAction } from "@/lib/action";
import { assertCan, recordUsage } from "@/lib/billing/entitlements";
import { loadBrandContext } from "@/lib/brand-context";
import { structuredCall } from "@/lib/ai/structured";
import { SLIDES_SYSTEM, buildSlidesPrompt, slidesSchema, toEditorSlides } from "@/lib/ai/slides";
import { stringList, toJson } from "@/lib/json";

/** The AI writes the words for a photo, carousel or video from a short description. */
export const writeSlides = workspaceAction(
  "content.create",
  z.object({
    topic: z.string().trim().min(3, "Describe what it's about in a few words").max(800),
    mode: z.enum(["single", "carousel", "video"]),
    count: z.number().int().min(1).max(8).default(4),
  }),
  async (input, ctx) => {
    await assertCan(ctx.workspace.id, { meter: "ai_generation" });
    const brand = await loadBrandContext(ctx.workspace.id);
    const profile = await db.brandProfile.findUnique({ where: { workspaceId: ctx.workspace.id }, select: { languages: true } });
    const language = stringList(profile?.languages)[0] ?? "English";
    const res = await structuredCall(slidesSchema, SLIDES_SYSTEM, buildSlidesPrompt(brand, { ...input, language }), { maxTokens: 2000, timeoutMs: 45_000, label: "slides" });
    if (!res) throw new UserError("No AI service is set up here yet. Type your words into the slides instead.");
    const slides = toEditorSlides(res.data, input.mode, input.count);
    if (!slides.length) throw new UserError("The AI didn't return usable words. Try describing the topic differently.");
    await recordUsage(ctx.workspace.id, ctx.user.id, "ai_generation", { provider: res.provider, model: res.model, kind: "design_slides" });
    return { ok: true, data: { slides } };
  },
);

/** Starts a draft post with designed photos or a video already attached, ready for its caption. */
export const startPostWithMedia = workspaceAction(
  "content.create",
  z.object({
    mediaAssetIds: z.array(z.string().uuid()).min(1).max(10),
    format: z.enum(["post", "carousel", "reel", "story"]),
    title: z.string().trim().max(200).default(""),
    altText: z.string().max(1500).default(""),
    madeWith: z.enum(["photo", "video"]),
  }),
  async (input, ctx) => {
    await assertCan(ctx.workspace.id, { write: true });
    const found = await db.mediaAsset.count({ where: { id: { in: input.mediaAssetIds }, workspaceId: ctx.workspace.id } });
    if (found !== new Set(input.mediaAssetIds).size) throw new UserError("Some of those files are no longer in your media library.");
    // Designs are made for Instagram first; pick a connected Instagram account if there is one.
    const accounts = await db.socialAccount.findMany({ where: { workspaceId: ctx.workspace.id, connectionStatus: "connected" }, orderBy: { createdAt: "asc" } });
    const account = accounts.find((a) => a.platform === "instagram" && !a.isDemo) ?? accounts.find((a) => a.platform === "instagram") ?? null;
    const item = await db.contentItem.create({
      data: {
        workspaceId: ctx.workspace.id,
        createdById: ctx.user.id,
        socialAccountId: account?.id ?? null,
        title: input.title,
        format: input.format,
        goal: "engagement",
        mediaAssetIds: toJson(input.mediaAssetIds),
        altText: input.altText,
        status: "draft",
      },
    });
    await db.contentActivity.create({
      data: { contentItemId: item.id, actorUserId: ctx.user.id, action: "created", note: input.madeWith === "video" ? "Started from a video made in the Video maker." : "Started from a design made in the Photo maker." },
    });
    revalidatePath("/app", "layout");
    return { ok: true, data: { id: item.id } };
  },
);
