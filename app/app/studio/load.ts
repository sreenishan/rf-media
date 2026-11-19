import "server-only";
import { autoFinishable } from "@/lib/automation-rules";
import { db } from "@/lib/db";
import type { WorkspaceContext } from "@/lib/workspace";
import { stringList, parseJson } from "@/lib/json";
import { integrationStatus } from "@/lib/integrations/oauth";
import { postingPermission } from "@/lib/account-capabilities";
import { getPlatform } from "@/lib/platforms";
import { env } from "@/lib/env";
import { resolveAiProvider } from "@/lib/ai/provider";
import { uploadsEnabled } from "@/lib/media";
import { aiLimit, getEntitlements, usageThisMonth } from "@/lib/billing/entitlements";
import { bestTimeFor, loadPosts } from "@/lib/analytics/queries";
import { aggregateEngagementRate, groupBy } from "@/lib/analytics/metrics";
import type { AccountPerformance } from "@/lib/ai/score";
import { hashtagPerformance, strongHashtags } from "@/lib/analytics/hashtags";
import { WINDOWS } from "@/lib/analytics/best-time";
import { describeRecurrence } from "@/lib/recurrence";
import type { StudioOptions, StudioItem } from "./studio";

export async function loadStudioOptions(ctx: WorkspaceContext): Promise<StudioOptions> {
  const ws = ctx.workspace.id;
  const [accounts, pillars, campaigns, brand, media, ent, used, best, recentPosts] = await Promise.all([
    db.socialAccount.findMany({ where: { workspaceId: ws, connectionStatus: { not: "disconnected" } }, orderBy: { createdAt: "asc" } }),
    db.contentPillar.findMany({ where: { workspaceId: ws, active: true }, orderBy: { createdAt: "asc" } }),
    db.campaign.findMany({ where: { workspaceId: ws, status: { in: ["planned", "active"] } }, orderBy: { createdAt: "desc" } }),
    db.brandProfile.findUnique({ where: { workspaceId: ws } }),
    db.mediaAsset.findMany({ where: { workspaceId: ws }, orderBy: { createdAt: "desc" }, take: 200 }),
    getEntitlements(ws),
    usageThisMonth(ws, "ai_generation"),
    bestTimeFor(ws, { timeZone: ctx.workspace.timezone }),
    loadPosts(ws, { from: new Date(Date.now() - 90 * 86400_000) }),
  ]);
  // Per-account format and pillar results (last 90 days) for the content score.
  const performance: Record<string, AccountPerformance> = {};
  for (const a of accounts) {
    const posts = recentPosts.filter((p) => p.socialAccountId === a.id);
    if (posts.length === 0) continue;
    const toMap = (groups: ReturnType<typeof groupBy>) => Object.fromEntries(groups.map((g) => [g.key, { er: g.engagementRate, posts: g.posts }]));
    performance[a.id] = {
      overall: aggregateEngagementRate(posts),
      byFormat: toMap(groupBy(posts, (p) => p.format)),
      byPillar: toMap(groupBy(posts, (p) => p.pillar?.name ?? null)),
      topHashtags: strongHashtags(hashtagPerformance(posts)).map((t) => ({ tag: t.tag, er: t.engagementRate!, uses: t.uses })),
    };
  }
  return {
    accounts: accounts.map((a) => ({
      id: a.id,
      platform: a.platform,
      name: a.displayName,
      username: a.username,
      isDemo: a.isDemo,
      status: a.connectionStatus,
      timezone: a.timezone,
      // Direct only when switched on here and the account allowed posting (as publishRoute decides).
      publishingVerified:
        integrationStatus(getPlatform(a.platform).id).publishingVerified &&
        postingPermission({ platform: a.platform, accountType: a.accountType, grantedScopes: stringList(a.grantedScopes) }).ok,
    })),
    pillars: pillars.map((p) => ({ id: p.id, name: p.name, color: p.color })),
    campaigns: campaigns.map((c) => ({ id: c.id, name: c.name })),
    brand: {
      tone: brand?.tone ?? "friendly",
      languages: stringList(brand?.languages).length ? stringList(brand?.languages) : ["English"],
      ctaPreferences: stringList(brand?.ctaPreferences),
      profileComplete: !!(brand?.audienceDescription && stringList(brand?.productsServices).length),
    },
    media: media.map((m) => ({
      id: m.id,
      fileName: m.fileName,
      mimeType: m.mimeType,
      sizeBytes: m.sizeBytes,
      width: m.width,
      height: m.height,
      durationSeconds: m.durationSeconds,
      folder: m.folder,
      tags: stringList(m.tags),
      createdAt: m.createdAt.toISOString(),
    })),
    uploadsEnabled,
    timezone: ctx.workspace.timezone,
    requireApproval: ctx.workspace.requireApproval,
    can: { create: ctx.can("content.create"), approve: ctx.can("content.approve"), publish: ctx.can("content.publish") },
    emailVerified: !!ctx.user.emailVerifiedAt,
    ai: { provider: resolveAiProvider(env), used, limit: aiLimit(ent.plan) },
    bestTimes:
      best?.status === "ok"
        ? best.recommendations.map((r) => ({ day: r.day, startHour: WINDOWS[r.window]!.start, label: r.label, confidence: r.confidence }))
        : [],
    performance,
  };
}

export async function loadStudioItem(ctx: WorkspaceContext, id: string): Promise<StudioItem | null> {
  const item = await db.contentItem.findFirst({
    where: { id, workspaceId: ctx.workspace.id },
    include: { versions: { orderBy: { versionNumber: "desc" }, take: 20 }, activities: { orderBy: { createdAt: "desc" }, take: 50 }, publishAttempts: { orderBy: { createdAt: "desc" }, take: 10 } },
  });
  if (!item) return null;
  const userIds = [...new Set([...item.activities.map((a) => a.actorUserId), ...item.versions.map((v) => v.createdById)].filter(Boolean) as string[])];
  const users = await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } });
  const nameOf = (uid: string | null) => users.find((u) => u.id === uid)?.name ?? "System";
  return {
    id: item.id,
    status: item.status,
    autoFinish: autoFinishable(item, ctx.workspace),
    socialAccountId: item.socialAccountId,
    campaignId: item.campaignId,
    contentPillarId: item.contentPillarId,
    title: item.title,
    goal: item.goal,
    format: item.format,
    hook: item.hook,
    caption: item.caption,
    script: item.script,
    cta: item.cta,
    hashtags: stringList(item.hashtags),
    altText: item.altText,
    mediaAssetIds: stringList(item.mediaAssetIds),
    reviewFlags: stringList(item.reviewFlags),
    aiAssisted: item.aiAssisted,
    scheduledAt: item.scheduledAt?.toISOString() ?? null,
    publishedAt: item.publishedAt?.toISOString() ?? null,
    publishedUrl: item.publishedUrl,
    simulated: !!item.platformPostId?.startsWith("demo_"),
    publishMode: item.publishMode,
    reminder: parseJson<{ reminderSentAt?: string; reason?: string }>(item.platformPayload, {}),
    lastError: item.lastError,
    rejectionReason: item.rejectionReason,
    createdById: item.createdById,
    recurrence: {
      recurrence: item.recurrence,
      until: item.recurrenceUntil?.toISOString() ?? null,
      sourceId: item.recurrenceSourceId,
      hasDate: !!item.scheduledAt,
      summary: describeRecurrence(item.recurrence, item.recurrenceUntil, ctx.workspace.timezone),
    },
    versions: item.versions.map((v) => ({ versionNumber: v.versionNumber, createdAt: v.createdAt.toISOString(), by: nameOf(v.createdById) })),
    activities: item.activities.map((a) => ({ id: a.id, action: a.action, note: a.note, by: nameOf(a.actorUserId), createdAt: a.createdAt.toISOString() })),
  };
}
