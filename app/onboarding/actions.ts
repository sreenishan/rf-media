"use server";

import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth/session";
import { getWorkspaceContext, WORKSPACE_COOKIE } from "@/lib/workspace";
import { createWorkspace } from "@/lib/workspace-setup";
import { workspaceSchema, brandSchema } from "@/lib/validation";
import { fail, toActionError, type ActionResult } from "@/lib/action";
import { toJson } from "@/lib/json";
import { can } from "@/lib/permissions";

export async function createWorkspaceAction(input: unknown): Promise<ActionResult<{ workspaceId: string }>> {
  try {
    const user = await getCurrentUser();
    if (!user) return fail("Please sign in again.");
    const parsed = workspaceSchema.safeParse(input);
    if (!parsed.success) return fail("Please check the highlighted fields.", parsed.error.flatten().fieldErrors);
    const workspace = await createWorkspace(user.id, parsed.data);
    (await cookies()).set(WORKSPACE_COOKIE, workspace.id, { httpOnly: true, sameSite: "lax", path: "/" });
    return { ok: true, data: { workspaceId: workspace.id } };
  } catch (err) {
    return toActionError(err);
  }
}

const brandPartial = brandSchema.partial();

/** Saves part of the brand profile during onboarding. */
export async function saveOnboardingBrand(input: unknown): Promise<ActionResult> {
  try {
    const ctx = await getWorkspaceContext();
    if (!ctx || !can(ctx.role, "brand.edit")) return fail("You don't have access to edit this brand profile.");
    const parsed = brandPartial.safeParse(input);
    if (!parsed.success) return fail("Please check the highlighted fields.", parsed.error.flatten().fieldErrors);
    const d = parsed.data;
    await db.brandProfile.update({
      where: { workspaceId: ctx.workspace.id },
      data: {
        ...(d.audienceDescription !== undefined && { audienceDescription: d.audienceDescription }),
        ...(d.goals && { goals: toJson(d.goals) }),
        ...(d.tone && { tone: d.tone }),
        ...(d.languages && { languages: toJson(d.languages) }),
        ...(d.productsServices && { productsServices: toJson(d.productsServices) }),
        ...(d.ctaPreferences && { ctaPreferences: toJson(d.ctaPreferences) }),
        ...(d.avoidTerms && { avoidTerms: toJson(d.avoidTerms) }),
        ...(d.location !== undefined && { location: d.location }),
      },
    });
    return { ok: true };
  } catch (err) {
    return toActionError(err);
  }
}

export async function completeOnboarding(): Promise<ActionResult> {
  try {
    const ctx = await getWorkspaceContext();
    if (!ctx) return fail("Please sign in again.");
    await db.workspace.update({ where: { id: ctx.workspace.id }, data: { onboardingCompletedAt: new Date() } });
    return { ok: true };
  } catch (err) {
    return toActionError(err);
  }
}
