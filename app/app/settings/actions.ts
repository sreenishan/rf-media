"use server";

import { z } from "zod";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { logAudit } from "@/lib/activity";
import { password as passwordSchema } from "@/lib/validation";
import { rateLimit } from "@/lib/rate-limit";
import { WORKSPACE_COOKIE } from "@/lib/workspace";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { sha256 } from "@/lib/crypto";
import { cleanColor, cleanLogoUrl } from "@/lib/report-branding";
import { getEntitlements } from "@/lib/billing/entitlements";
import { workspaceCleanupJobs } from "@/lib/media-cleanup";

function isValidTimezone(tz: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const updateWorkspace = workspaceAction(
  "workspace.manage",
  z.object({
    name: z.string().trim().min(2, "Enter a workspace name").max(80),
    timezone: z.string().trim().min(1).max(64).refine(isValidTimezone, "Enter a valid IANA timezone, e.g. Asia/Kolkata"),
  }),
  async (input, ctx) => {
    await db.workspace.update({ where: { id: ctx.workspace.id }, data: input });
    await logAudit(ctx.workspace.id, ctx.user.id, "workspace.updated", "workspace", ctx.workspace.id, input);
    revalidatePath("/app", "layout");
    return { ok: true, message: "Workspace settings saved" };
  },
);

// Defined at module level: in a "use server" file, inline functions inside an exported action's
// arguments are compiled as server actions themselves (and must then be async).
const reportBrandingSchema = z.object({
  name: z.string().trim().max(80, "Keep the name under 80 characters").default(""),
  color: z
    .string()
    .trim()
    .refine((v) => v === "" || cleanColor(v) !== null, "Use a colour like #4f46e5")
    .default(""),
  logoUrl: z
    .string()
    .trim()
    .refine((v) => v === "" || cleanLogoUrl(v) !== null, "Use a full https:// link to an image")
    .default(""),
  hideCredit: z.boolean().default(false),
});

export const updateReportBranding = workspaceAction(
  "workspace.manage",
  reportBrandingSchema,
  async (input, ctx) => {
    const ent = await getEntitlements(ctx.workspace.id);
    if (input.hideCredit && !ent.has("white_label")) throw new UserError("Removing the RF Media credit is part of the Agency plan.");
    await db.workspace.update({
      where: { id: ctx.workspace.id },
      data: { reportBrandName: input.name, reportBrandColor: input.color ? cleanColor(input.color)! : "", reportLogoUrl: input.logoUrl ? cleanLogoUrl(input.logoUrl)! : "", reportHideCredit: input.hideCredit },
    });
    await logAudit(ctx.workspace.id, ctx.user.id, "workspace.report_branding", "workspace", ctx.workspace.id, { name: input.name, hasLogo: !!input.logoUrl, hideCredit: input.hideCredit });
    revalidatePath("/app/settings");
    revalidatePath("/app/reports", "layout");
    return { ok: true, message: "Report branding saved" };
  },
);

export const updateDigestPreference = workspaceAction("view", z.object({ enabled: z.boolean() }), async ({ enabled }, ctx) => {
  await db.workspaceMember.updateMany({ where: { workspaceId: ctx.workspace.id, userId: ctx.user.id }, data: { weeklyDigest: enabled } });
  revalidatePath("/app/settings");
  return { ok: true, message: enabled ? "Weekly summary turned on" : "Weekly summary turned off" };
});

export const updateProfile = workspaceAction("view", z.object({ name: z.string().trim().min(2, "Enter your name").max(80) }), async ({ name }, ctx) => {
  await db.user.update({ where: { id: ctx.user.id }, data: { name } });
  revalidatePath("/app", "layout");
  return { ok: true, message: "Profile updated" };
});

export const changePassword = workspaceAction(
  "view",
  z.object({ currentPassword: z.string().min(1, "Enter your current password"), newPassword: passwordSchema }),
  async ({ currentPassword, newPassword }, ctx) => {
    if (!(await rateLimit(`pwchange:${ctx.user.id}`, 5, 900))) throw new UserError("Too many attempts. Try again in 15 minutes.");
    const user = await db.user.findUnique({ where: { id: ctx.user.id } });
    if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
      return { ok: false, error: "Current password is incorrect.", fieldErrors: { currentPassword: ["Current password is incorrect"] } };
    }
    await db.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(newPassword, 12) } });
    // Sign out other sessions, keep this one.
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    await db.session.deleteMany({ where: { userId: user.id, ...(token && { tokenHash: { not: sha256(token) } }) } });
    return { ok: true, message: "Password changed. Other devices were signed out." };
  },
);

export const deleteWorkspace = workspaceAction("workspace.delete", z.object({ confirmName: z.string() }), async ({ confirmName }, ctx) => {
  if (ctx.workspace.ownerUserId !== ctx.user.id) throw new UserError("Only the workspace owner can delete it.");
  if (confirmName.trim() !== ctx.workspace.name) throw new UserError("The name you typed doesn't match the workspace name.");
  // The cascade removes the media library's rows but not the files in storage, so jobs created with
  // the deletion delete them (lib/media-cleanup). Job rows have no foreign key, so they outlive it.
  const assets = await db.mediaAsset.findMany({ where: { workspaceId: ctx.workspace.id }, select: { storagePath: true, mimeType: true } });
  // Cascades remove members, content, accounts (including encrypted tokens), analytics, leads, etc.
  await db.$transaction([db.workspace.delete({ where: { id: ctx.workspace.id } }), db.job.createMany({ data: workspaceCleanupJobs(ctx.workspace.id, assets) })]);
  (await cookies()).delete(WORKSPACE_COOKIE);
  const remaining = await db.workspaceMember.count({ where: { userId: ctx.user.id, status: "active" } });
  return { ok: true, data: { redirect: remaining > 0 ? "/app" : "/onboarding" } };
});
