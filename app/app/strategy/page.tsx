import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { loadPosts } from "@/lib/analytics/queries";
import { aggregateEngagementRate, groupBy } from "@/lib/analytics/metrics";
import { stringList } from "@/lib/json";
import { dayKey } from "@/lib/time";
import { getPlatform } from "@/lib/platforms";
import { PageHeader } from "@/components/ui/misc";
import { DataSource, DemoNotice } from "@/components/domain";
import { StrategyClient } from "./client";

export const metadata = { title: "What to post" };

export default async function StrategyPage() {
  const ctx = await requireWorkspace();
  const ws = ctx.workspace.id;
  const [pillars, accounts, brand, posts, recentItems] = await Promise.all([
    db.contentPillar.findMany({ where: { workspaceId: ws }, orderBy: { createdAt: "asc" } }),
    db.socialAccount.findMany({ where: { workspaceId: ws, connectionStatus: "connected" } }),
    db.brandProfile.findUnique({ where: { workspaceId: ws } }),
    loadPosts(ws, { from: new Date(Date.now() - 90 * 86400_000) }),
    db.contentItem.findMany({ where: { workspaceId: ws, createdAt: { gte: new Date(Date.now() - 30 * 86400_000) } }, select: { contentPillarId: true } }),
  ]);
  const byPillar = groupBy(posts, (p) => p.contentPillarId);
  const overall = aggregateEngagementRate(posts);
  const goals = stringList(brand?.goals);

  // Pillar recommendations — each grounded in a specific observation.
  const insights: { title: string; detail: string }[] = [];
  const active = pillars.filter((p) => p.active);
  const best = byPillar.filter((b) => b.posts >= 4).sort((a, b) => (b.engagementRate ?? 0) - (a.engagementRate ?? 0))[0];
  const bestPillar = best && pillars.find((p) => p.id === best.key);
  if (bestPillar && overall !== null && (best.engagementRate ?? 0) > overall * 1.1) {
    insights.push({ title: `Strengthen “${bestPillar.name}”`, detail: `${best.engagementRate!.toFixed(1)}% engagement across ${best.posts} posts vs ${overall.toFixed(1)}% overall (last 90 days).` });
  }
  for (const p of active) {
    const used = recentItems.filter((i) => i.contentPillarId === p.id).length + posts.filter((x) => x.contentPillarId === p.id && x.publishedAt > new Date(Date.now() - 30 * 86400_000)).length;
    if (used === 0) insights.push({ title: `“${p.name}” hasn't been used in 30 days`, detail: "Plan at least one post, or pause the pillar if it no longer fits your goals." });
  }
  if ((goals.includes("leads") || goals.includes("sales")) && !active.some((p) => ["leads", "sales"].includes(p.objective))) {
    insights.push({ title: "Add a conversion-focused pillar", detail: "Your goals include leads or sales, but no active pillar has that objective." });
  }
  const untagged = posts.filter((p) => !p.contentPillarId).length;
  if (posts.length && untagged / posts.length > 0.4) {
    insights.push({ title: "Tag more posts with pillars", detail: `${untagged} of ${posts.length} recent posts have no pillar, which limits topic comparisons.` });
  }

  const today = dayKey(new Date(), ctx.workspace.timezone);
  const d = new Date(`${today}T12:00:00Z`);
  const nextMonday = new Date(d.getTime() + (((8 - d.getUTCDay()) % 7) || 7) * 86400_000).toISOString().slice(0, 10);

  // Trust labelling: pillar rates are only as real as the accounts behind them.
  const hasDemo = accounts.some((a) => a.isDemo) || posts.some((p) => p.socialAccount.isDemo);
  const allDemo = accounts.length > 0 && accounts.every((a) => a.isDemo);
  const lastSync = accounts.reduce<Date | null>((m, a) => (a.lastSyncAt && (!m || a.lastSyncAt > m) ? a.lastSyncAt : m), null);

  return (
    <>
      <PageHeader
        title="What to post"
        description="Your content themes (also called pillars) are the topics you keep coming back to. Balance them around your goals, then turn them into a weekly plan."
      />
      {hasDemo && <DemoNotice />}
      <StrategyClient
        canEdit={ctx.can("content.create")}
        pillars={pillars.map((p) => {
          const g = byPillar.find((b) => b.key === p.id);
          return { id: p.id, name: p.name, description: p.description, objective: p.objective, color: p.color, active: p.active, posts: g?.posts ?? 0, engagementRate: g?.engagementRate ?? null };
        })}
        overall={overall}
        pillarsFooter={
          // Rendered on the server so the relative "Last synced" text isn't recomputed during hydration.
          <DataSource
            className="border-t border-border px-5 py-3"
            source={allDemo ? "Demo data (sample accounts)" : hasDemo ? "Demo data + connected platforms" : "Platform-reported post metrics"}
            syncedAt={lastSync}
            sample={`${posts.length} posts, last 90 days`}
          />
        }
        insights={insights}
        accounts={accounts.map((a) => ({ id: a.id, label: `${getPlatform(a.platform).name} · ${a.displayName}`, platform: a.platform }))}
        defaultWeekStart={nextMonday}
        timezone={ctx.workspace.timezone}
      />
    </>
  );
}
