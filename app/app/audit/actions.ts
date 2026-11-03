"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { auditAccount } from "@/lib/analytics/queries";
import { assertCan } from "@/lib/billing/entitlements";
import { logAudit } from "@/lib/activity";

export const runAuditAction = workspaceAction("insights.manage", z.object({ accountId: z.string().uuid() }), async ({ accountId }, ctx) => {
  await assertCan(ctx.workspace.id, { feature: "audit" });
  const account = await db.socialAccount.findFirst({ where: { id: accountId, workspaceId: ctx.workspace.id } });
  if (!account) throw new UserError("Account not found.");
  const report = await auditAccount(ctx.workspace.id, accountId);
  await logAudit(ctx.workspace.id, ctx.user.id, "audit.run", "audit_report", report.id, { accountId });
  revalidatePath("/app", "layout");
  return { ok: true, data: { id: report.id }, message: "Audit complete. New opportunities were added to your action plan." };
});

export const runAllAudits = workspaceAction("insights.manage", z.object({}), async (_i, ctx) => {
  await assertCan(ctx.workspace.id, { feature: "audit" });
  const accounts = await db.socialAccount.findMany({ where: { workspaceId: ctx.workspace.id, connectionStatus: "connected" } });
  if (!accounts.length) throw new UserError("Connect an account first.");
  for (const a of accounts) await auditAccount(ctx.workspace.id, a.id);
  revalidatePath("/app", "layout");
  return { ok: true, message: `Refreshed recommendations from ${accounts.length} account${accounts.length > 1 ? "s" : ""}.` };
});

export const updateRecommendation = workspaceAction(
  "insights.manage",
  z.object({ id: z.string().uuid(), status: z.enum(["new", "accepted", "completed", "dismissed"]) }),
  async ({ id, status }, ctx) => {
    const res = await db.recommendation.updateMany({
      where: { id, workspaceId: ctx.workspace.id },
      data: { status, completedAt: status === "completed" ? new Date() : null },
    });
    if (!res.count) throw new UserError("Recommendation not found.");
    revalidatePath("/app", "layout");
    const msg = { new: "Moved back to new.", accepted: "Added to your plan.", completed: "Marked as done.", dismissed: "Dismissed. It won't come back unless the evidence changes." }[status];
    return { ok: true, message: msg };
  },
);
