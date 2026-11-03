import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authorize, ForbiddenError } from "@/lib/workspace";
import { logAudit } from "@/lib/activity";

export const dynamic = "force-dynamic";

/** Workspace data export. Token columns, password hashes and other secrets are never selected. */
export async function GET() {
  try {
    const ctx = await authorize("workspace.manage");
    const workspaceId = ctx.workspace.id;
    const where = { workspaceId };
    const [workspace, members, brandProfile, socialAccounts, pillars, content, media, posts, metrics, audits, recommendations, competitors, campaigns, links, leads, reports, invoices] =
      await Promise.all([
        db.workspace.findUnique({ where: { id: workspaceId }, select: { id: true, name: true, timezone: true, planId: true, requireApproval: true, createdAt: true } }),
        db.workspaceMember.findMany({ where, select: { role: true, status: true, createdAt: true, user: { select: { name: true, email: true } } } }),
        db.brandProfile.findUnique({ where }),
        db.socialAccount.findMany({
          where,
          select: { id: true, platform: true, username: true, displayName: true, accountType: true, connectionStatus: true, isDemo: true, grantedScopes: true, lastSyncAt: true, createdAt: true },
        }),
        db.contentPillar.findMany({ where }),
        db.contentItem.findMany({ where, include: { versions: true, activities: true } }),
        db.mediaAsset.findMany({ where }),
        db.platformPost.findMany({ where }),
        db.accountMetricDaily.findMany({ where }),
        db.auditReport.findMany({ where }),
        db.recommendation.findMany({ where }),
        db.competitor.findMany({ where }),
        db.campaign.findMany({ where }),
        db.trackedLink.findMany({ where }),
        db.lead.findMany({ where }),
        db.report.findMany({ where }),
        db.invoice.findMany({ where }),
      ]);
    await logAudit(workspaceId, ctx.user.id, "workspace.exported", "workspace", workspaceId);
    const body = JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        workspace,
        members,
        brandProfile,
        socialAccounts,
        contentPillars: pillars,
        content,
        mediaAssets: media,
        platformPosts: posts,
        accountMetrics: metrics,
        auditReports: audits,
        recommendations,
        competitors,
        campaigns,
        trackedLinks: links,
        leads,
        reports,
        invoices,
      },
      null,
      2,
    );
    return new NextResponse(body, {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="workspace-export-${new Date().toISOString().slice(0, 10)}.json"`,
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
    throw err;
  }
}
