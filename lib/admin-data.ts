import "server-only";
import { db, searchText } from "@/lib/db";
import { getPlan } from "@/lib/billing/plans";
import { SCHEDULER_HEARTBEAT_KEY } from "@/lib/jobs/queue";
import { SCHEDULER_GRACE_MINUTES } from "@/lib/admin";

const DAY = 86400_000;

/** Platform-wide numbers for the internal admin dashboard (read-only). */
export async function adminOverview(opts: { q?: string } = {}, now = new Date()) {
  const weekAgo = new Date(now.getTime() - 7 * DAY);
  const monthAgo = new Date(now.getTime() - 30 * DAY);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const stuckBefore = new Date(now.getTime() - 10 * 60_000);

  const [users, newUsers, verifiedUsers, workspaces, subs, jobsDue, jobsOverdue, jobsStuck, deadJobs, lastSucceeded, recentAccess, heartbeat] = await Promise.all([
    db.user.count(),
    db.user.count({ where: { createdAt: { gte: weekAgo } } }),
    db.user.count({ where: { emailVerifiedAt: { not: null } } }),
    db.workspace.findMany({
      where: opts.q ? { name: searchText(opts.q) } : {},
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { id: true, name: true, ownerUserId: true, createdAt: true, onboardingCompletedAt: true },
    }),
    db.subscription.findMany({ select: { workspaceId: true, planId: true, status: true, currentPeriodEnd: true } }),
    db.job.count({ where: { status: "queued", runAt: { lte: now } } }),
    // Overdue: waited longer than a scheduler interval plus slack, so the scheduler isn't keeping up.
    db.job.count({ where: { status: "queued", runAt: { lte: new Date(now.getTime() - SCHEDULER_GRACE_MINUTES * 60_000) } } }),
    db.job.count({ where: { status: "running", lockedAt: { lt: stuckBefore } } }),
    db.job.findMany({ where: { status: { in: ["dead", "failed"] }, updatedAt: { gte: new Date(now.getTime() - 7 * DAY) } }, orderBy: { updatedAt: "desc" }, take: 25 }),
    // attempts > 0: only jobs the runner actually ran. Upload holds are marked succeeded by the upload
    // request itself (attempts 0), which says nothing about whether the runner is working.
    db.job.findFirst({ where: { status: "succeeded", attempts: { gt: 0 }, idempotencyKey: { not: SCHEDULER_HEARTBEAT_KEY } }, orderBy: { updatedAt: "desc" }, select: { updatedAt: true } }),
    db.adminAccessLog.findMany({ orderBy: { createdAt: "desc" }, take: 20 }),
    db.job.findUnique({ where: { idempotencyKey: SCHEDULER_HEARTBEAT_KEY }, select: { updatedAt: true } }),
  ]);

  const ids = workspaces.map((w) => w.id);
  const [owners, members, accounts, posts, aiUsage, failedPosts] = await Promise.all([
    db.user.findMany({ where: { id: { in: [...new Set(workspaces.map((w) => w.ownerUserId))] } }, select: { id: true, email: true } }),
    db.workspaceMember.groupBy({ by: ["workspaceId"], where: { workspaceId: { in: ids }, status: "active" }, _count: { _all: true } }),
    db.socialAccount.groupBy({ by: ["workspaceId"], where: { workspaceId: { in: ids }, connectionStatus: { not: "disconnected" } }, _count: { _all: true } }),
    db.contentItem.groupBy({ by: ["workspaceId"], where: { workspaceId: { in: ids }, status: "published", publishedAt: { gte: monthAgo } }, _count: { _all: true } }),
    db.usageEvent.groupBy({ by: ["workspaceId"], where: { workspaceId: { in: ids }, eventType: "ai_generation", occurredAt: { gte: monthStart } }, _sum: { quantity: true } }),
    db.contentItem.groupBy({ by: ["workspaceId"], where: { workspaceId: { in: ids }, status: "failed" }, _count: { _all: true } }),
  ]);
  const ownerEmail = new Map(owners.map((o) => [o.id, o.email]));
  const count = (rows: { workspaceId: string; _count: { _all: number } }[]) => new Map(rows.map((r) => [r.workspaceId, r._count._all]));
  const memberN = count(members);
  const accountN = count(accounts);
  const postN = count(posts);
  const failedN = count(failedPosts);
  const aiN = new Map(aiUsage.map((r) => [r.workspaceId, r._sum.quantity ?? 0]));
  const subOf = new Map(subs.map((s) => [s.workspaceId, s]));

  const planCounts = { trialing: 0, active: 0, past_due: 0, canceled: 0, none: 0 } as Record<string, number>;
  for (const s of subs) planCounts[s.status] = (planCounts[s.status] ?? 0) + 1;

  return {
    totals: {
      users,
      newUsers,
      verifiedUsers,
      workspaces: await db.workspace.count(),
      trialing: planCounts.trialing ?? 0,
      paying: planCounts.active ?? 0,
      pastDue: planCounts.past_due ?? 0,
    },
    jobs: { due: jobsDue, overdue: jobsOverdue, stuck: jobsStuck, lastSucceededAt: lastSucceeded?.updatedAt ?? null, schedulerCalledAt: heartbeat?.updatedAt ?? null, dead: deadJobs },
    workspaces: workspaces.map((w) => {
      const sub = subOf.get(w.id);
      return {
        id: w.id,
        name: w.name,
        ownerEmail: ownerEmail.get(w.ownerUserId) ?? "—",
        createdAt: w.createdAt,
        onboarded: !!w.onboardingCompletedAt,
        plan: sub ? getPlan(sub.planId).name : "—",
        status: sub?.status ?? "none",
        periodEnd: sub?.currentPeriodEnd ?? null,
        members: memberN.get(w.id) ?? 0,
        accounts: accountN.get(w.id) ?? 0,
        postsPublished30d: postN.get(w.id) ?? 0,
        aiThisMonth: aiN.get(w.id) ?? 0,
        failedPosts: failedN.get(w.id) ?? 0,
      };
    }),
    recentAccess,
  };
}
