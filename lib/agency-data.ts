import "server-only";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { getEntitlements } from "@/lib/billing/entitlements";
import { overview, rangeFromParam } from "@/lib/analytics/queries";
import type { WorkspaceSummary } from "@/lib/agency";

/**
 * Summaries for every workspace the user is an active member of. Each workspace's numbers are only
 * included where the user's role in *that* workspace allows them (analytics, approvals, revenue).
 */
export async function workspaceSummaries(memberships: { workspaceId: string; role: string; workspace: { id: string; name: string } }[]): Promise<WorkspaceSummary[]> {
  const now = new Date();
  const week = new Date(now.getTime() + 7 * 86400_000);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const range = rangeFromParam("30", now);

  return Promise.all(
    memberships.map(async ({ workspaceId: ws, role, workspace }): Promise<WorkspaceSummary> => {
      const seeAnalytics = can(role, "analytics.view");
      const seeApprovals = can(role, "content.approve");
      const seeRevenue = can(role, "revenue.manage");
      const [ent, accounts, scheduled, review, failed, leads, ov] = await Promise.all([
        getEntitlements(ws),
        db.socialAccount.findMany({ where: { workspaceId: ws, connectionStatus: { not: "disconnected" } }, select: { connectionStatus: true, isDemo: true } }),
        db.contentItem.count({ where: { workspaceId: ws, status: "scheduled", scheduledAt: { gte: now, lt: week } } }),
        seeApprovals ? db.contentItem.count({ where: { workspaceId: ws, status: "review" } }) : Promise.resolve(null),
        db.contentItem.count({ where: { workspaceId: ws, status: "failed" } }),
        seeRevenue ? db.lead.count({ where: { workspaceId: ws, createdAt: { gte: monthStart } } }) : Promise.resolve(null),
        seeAnalytics ? overview(ws, range) : Promise.resolve(null),
      ]);
      return {
        id: ws,
        name: workspace.name,
        role,
        planName: ent.plan.name,
        status: ent.status,
        trialDaysLeft: ent.trialDaysLeft,
        readOnly: ent.readOnly,
        accounts: accounts.length,
        accountsNeedingReconnect: accounts.filter((a) => ["expired", "revoked", "error"].includes(a.connectionStatus)).length,
        isDemo: accounts.some((a) => a.isDemo),
        kpis: ov
          ? {
              posts: ov.totals.posts,
              reach: ov.totals.reach,
              reachChange: ov.totals.reachChange,
              engagementRate: ov.totals.engagementRate,
              engagementRateChange: ov.totals.engagementRateChange,
            }
          : null,
        scheduledNext7Days: scheduled,
        awaitingApproval: review,
        failed,
        leadsThisMonth: leads,
      };
    }),
  );
}
