"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { overview, rangeFromParam } from "@/lib/analytics/queries";
import { engagementRate } from "@/lib/analytics/metrics";
import { getEntitlements, recordUsage } from "@/lib/billing/entitlements";
import { toJson } from "@/lib/json";

export type ReportData = {
  workspaceName: string;
  timezone: string;
  periodDays: number;
  hasDemo: boolean;
  accounts: { platform: string; name: string; isDemo: boolean }[];
  totals: Awaited<ReturnType<typeof overview>>["totals"];
  /** What the trend's impressions series holds ("Views" for Instagram). Missing in reports saved before it was recorded. */
  impressionsLabel?: string;
  trend: { date: string; reach: number; impressions?: number; engagements: number; followers: number }[];
  byFormat: { key: string; posts: number; engagementRate: number | null }[];
  byPillar: { key: string; posts: number; engagementRate: number | null }[];
  topPosts: { caption: string; platform: string; format: string; publishedAt: string; reach: number | null; engagementRate: number | null }[];
  recommendations: { completed: number; open: number; items: { title: string; status: string }[] };
  revenue: { leads: number; won: number; value: number; clicks: number } | null;
  notes: string;
  lastSync: string | null;
};

export const createReport = workspaceAction(
  "reports.create",
  z.object({ title: z.string().trim().min(2, "Give the report a title").max(120), days: z.enum(["7", "30", "90"]), notes: z.string().trim().max(2000).default("") }),
  async ({ title, days, notes }, ctx) => {
    const ws = ctx.workspace.id;
    const range = rangeFromParam(days, ctx.workspace.timezone);
    const ov = await overview(ws, range);
    if (!ov.accounts.length) throw new UserError("Connect an account before creating reports.");
    const ent = await getEntitlements(ws);
    const [recs, leads, clicks] = await Promise.all([
      db.recommendation.findMany({ where: { workspaceId: ws }, select: { title: true, status: true, completedAt: true } }),
      ent.has("leads") ? db.lead.findMany({ where: { workspaceId: ws, createdAt: { gte: range.from } }, select: { status: true, valueAmount: true } }) : Promise.resolve(null),
      ent.has("leads") ? db.linkClick.count({ where: { trackedLink: { workspaceId: ws }, occurredAt: { gte: range.from } } }) : Promise.resolve(0),
    ]);
    const data: ReportData = {
      workspaceName: ctx.workspace.name,
      timezone: ctx.workspace.timezone,
      periodDays: range.days,
      hasDemo: ov.hasDemo,
      accounts: ov.accounts.map((a) => ({ platform: a.platform, name: a.displayName, isDemo: a.isDemo })),
      totals: ov.totals,
      impressionsLabel: ov.labels.impressions,
      trend: ov.trend,
      byFormat: ov.byFormat.map(({ key, posts, engagementRate }) => ({ key, posts, engagementRate })),
      byPillar: ov.byPillar.map(({ key, posts, engagementRate }) => ({ key, posts, engagementRate })),
      topPosts: [...ov.posts]
        .sort((a, b) => (b.reach ?? 0) - (a.reach ?? 0))
        .slice(0, 5)
        .map((p) => ({ caption: p.caption, platform: p.socialAccount.platform, format: p.format, publishedAt: p.publishedAt.toISOString(), reach: p.reach, engagementRate: engagementRate(p) })),
      recommendations: {
        completed: recs.filter((r) => r.status === "completed" && r.completedAt && r.completedAt >= range.from).length,
        open: recs.filter((r) => r.status === "new" || r.status === "accepted").length,
        items: recs.filter((r) => r.status === "accepted" || (r.status === "completed" && r.completedAt && r.completedAt >= range.from)).slice(0, 8).map((r) => ({ title: r.title, status: r.status })),
      },
      revenue: leads ? { leads: leads.length, won: leads.filter((l) => l.status === "won").length, value: leads.filter((l) => l.status === "won").reduce((s, l) => s + (l.valueAmount ?? 0), 0), clicks } : null,
      notes,
      lastSync: ov.lastSync?.toISOString() ?? null,
    };
    const report = await db.report.create({
      data: { workspaceId: ws, title, type: ent.has("advanced_reports") ? "advanced" : "performance", periodStart: range.from, periodEnd: range.to, dataJson: toJson(data), createdById: ctx.user.id },
    });
    await recordUsage(ws, ctx.user.id, "report_export", { reportId: report.id });
    revalidatePath("/app/reports");
    return { ok: true, data: { id: report.id }, message: "Report created." };
  },
);

export const deleteReport = workspaceAction("reports.create", z.object({ id: z.string().uuid() }), async ({ id }, ctx) => {
  const res = await db.report.deleteMany({ where: { id, workspaceId: ctx.workspace.id } });
  if (!res.count) throw new UserError("Report not found.");
  revalidatePath("/app/reports");
  return { ok: true, message: "Report deleted." };
});
