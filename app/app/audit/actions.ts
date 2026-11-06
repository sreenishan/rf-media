"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { auditAccount } from "@/lib/analytics/queries";
import { assertCan, recordUsage } from "@/lib/billing/entitlements";
import { toJson } from "@/lib/json";
import { gatherAccountFacts } from "@/lib/account-report-facts";
import { REPORT_SYSTEM, buildReportPrompt, reportSchema, templateReport, verifyReport, type RawReport } from "@/lib/account-report";
import { structuredCall } from "@/lib/ai/structured";
import { AiBusyError } from "@/lib/ai/generate";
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

/**
 * Writes an AI account report from the account's measured data. Uses one AI generation. Without
 * an AI provider it saves a report built from the same facts, clearly marked as not AI-written.
 */
export const runAccountReport = workspaceAction("insights.manage", z.object({ accountId: z.string().uuid() }), async ({ accountId }, ctx) => {
  await assertCan(ctx.workspace.id, { feature: "audit", meter: "ai_generation", write: true });
  const account = await db.socialAccount.findFirst({ where: { id: accountId, workspaceId: ctx.workspace.id } });
  if (!account) throw new UserError("Account not found.");
  const blocks = await gatherAccountFacts(ctx.workspace.id, account.id);
  let ai: Awaited<ReturnType<typeof structuredCall<RawReport>>>;
  try {
    ai = await structuredCall(reportSchema, REPORT_SYSTEM, buildReportPrompt(blocks), { maxTokens: 6000, timeoutMs: 50_000, label: "account-report" });
  } catch (err) {
    if (err instanceof AiBusyError) throw new UserError("The AI service is busy right now. Try again in a minute.");
    throw err;
  }
  const report = ai ? verifyReport(ai.data, blocks) : templateReport(blocks);
  const saved = await db.accountReport.create({
    data: {
      workspaceId: ctx.workspace.id,
      socialAccountId: account.id,
      createdById: ctx.user.id,
      reportJson: toJson(report),
      method: report.method,
      provider: ai?.provider ?? "none",
      model: ai?.model ?? "",
      isDemo: account.isDemo,
    },
  });
  if (ai) await recordUsage(ctx.workspace.id, ctx.user.id, "ai_generation", { provider: ai.provider, model: ai.model, accountReport: saved.id });
  await logAudit(ctx.workspace.id, ctx.user.id, "account_report.created", "account_report", saved.id, { accountId: account.id, method: report.method, removed: report.removed });
  revalidatePath("/app/audit");
  return { ok: true, data: { id: saved.id }, message: ai ? "AI report ready." : "Report ready (AI isn't set up here, so it lists your data without AI analysis)." };
});
