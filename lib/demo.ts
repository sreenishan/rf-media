import "server-only";
import { db } from "@/lib/db";
import { getPlatform, type PlatformId, type Format } from "@/lib/platforms";

/**
 * Demo data for development and staging only (callers must check `demoAllowed`).
 * Everything written here is marked `isDemo` / source "demo" and labelled in the UI.
 * Data is deterministic per account so screens are stable across reloads.
 */
function rng(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEMO_HANDLES: Record<PlatformId, { username: string; displayName: string; followers: number }> = {
  instagram: { username: "demo.studio", displayName: "Demo Studio", followers: 4200 },
  facebook: { username: "Demo Studio Page", displayName: "Demo Studio", followers: 2600 },
  linkedin: { username: "demo-studio", displayName: "Demo Studio", followers: 1300 },
  youtube: { username: "@demostudio", displayName: "Demo Studio", followers: 900 },
  tiktok: { username: "@demostudio", displayName: "Demo Studio", followers: 1800 },
  pinterest: { username: "demostudio", displayName: "Demo Studio", followers: 700 },
  x: { username: "@demostudio", displayName: "Demo Studio", followers: 1100 },
};

// Audience activity curve by hour (0-23) in account timezone; peaks at lunch and evening.
const HOUR_WEIGHT = [0.2, 0.15, 0.1, 0.1, 0.1, 0.2, 0.4, 0.6, 0.8, 0.85, 0.8, 0.9, 1.1, 1.15, 0.9, 0.8, 0.85, 1.0, 1.25, 1.35, 1.3, 1.1, 0.7, 0.4];
const DAY_WEIGHT = [0.85, 0.95, 1.05, 1.1, 1.0, 0.9, 0.8]; // Sun..Sat

const CAPTIONS = [
  "3 things to know before your first visit",
  "Behind the scenes of a busy Saturday",
  "This month's offer, explained",
  "Answering your most-asked question",
  "Meet the team",
  "A quick tip you can try today",
  "How we prepare every morning",
  "Common myths, cleared up",
  "What's new this week",
  "Your questions, answered live",
];

/** Demo hashtags follow each post's pillar and format, so hashtag insights have real differences to show. */
const PILLAR_TAGS: Record<string, string[]> = {
  Education: ["tips", "howto"],
  "Product & services": ["newarrivals"],
  "Customer proof": ["happycustomers", "reviews"],
  "Behind the scenes": ["behindthescenes"],
  Offers: ["offer", "sale"],
  Community: ["local", "community"],
};

function demoCaption(base: string, pillarName: string | null, format: string, i: number) {
  // Chosen by index, not rand(), so adding hashtags doesn't change the generated metrics.
  const tags = [...(pillarName ? (PILLAR_TAGS[pillarName] ?? []) : []), ...(format === "reel" ? ["reels"] : []), ...(i % 3 === 0 ? ["smallbusiness"] : [])];
  return tags.length ? `${base}

${tags.map((t) => `#${t}`).join(" ")}` : base;
}

export async function createDemoAccount(workspaceId: string, platform: PlatformId) {
  const meta = getPlatform(platform);
  const h = DEMO_HANDLES[platform];
  const workspace = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
  const account = await db.socialAccount.upsert({
    where: { workspaceId_platform_platformAccountId: { workspaceId, platform, platformAccountId: `demo-${platform}` } },
    create: {
      workspaceId,
      platform,
      platformAccountId: `demo-${platform}`,
      username: h.username,
      displayName: `${h.displayName} (demo)`,
      accountType: "business",
      isDemo: true,
      connectionStatus: "connected",
      grantedScopes: JSON.stringify(meta.scopes.map((s) => s.scope)),
      timezone: workspace.timezone,
    },
    update: { connectionStatus: "connected", lastError: null },
  });
  await generateDemoData(account.id);
  return account;
}

/** (Re)generates 90 days of demo metrics and ~70 demo posts for a demo account. */
export async function generateDemoData(socialAccountId: string) {
  const account = await db.socialAccount.findUniqueOrThrow({ where: { id: socialAccountId } });
  if (!account.isDemo) throw new Error("Refusing to generate demo data for a real account");
  const meta = getPlatform(account.platform);
  const rand = rng(account.id);
  const pillars = await db.contentPillar.findMany({ where: { workspaceId: account.workspaceId, active: true } });
  const days = 90;
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  await db.$transaction([
    db.accountMetricDaily.deleteMany({ where: { socialAccountId } }),
    db.platformPost.deleteMany({ where: { socialAccountId, source: "demo" } }),
  ]);

  let followers = DEMO_HANDLES[account.platform as PlatformId]?.followers ?? 1000;
  const metrics = [];
  for (let d = days; d >= 1; d--) {
    const date = new Date(today.getTime() - d * 86400_000);
    followers += Math.round((rand() - 0.3) * 14);
    const reach = Math.round(followers * (0.18 + rand() * 0.22) * DAY_WEIGHT[date.getUTCDay()]!);
    metrics.push({
      workspaceId: account.workspaceId,
      socialAccountId,
      date,
      followers,
      reach,
      impressions: Math.round(reach * (1.3 + rand() * 0.5)),
      profileVisits: Math.round(reach * (0.02 + rand() * 0.03)),
      linkClicks: Math.round(reach * (0.003 + rand() * 0.006)),
      source: "demo",
    });
  }
  await db.accountMetricDaily.createMany({ data: metrics });

  const formats = meta.formats.filter((f) => f !== "story") as Format[];
  // Formats differ in performance so the format comparison has something to show.
  const formatBoost: Partial<Record<Format, number>> = { reel: 1.6, short: 1.5, carousel: 1.3, video: 1.2, post: 1, article: 0.9, pin: 1, thread: 1 };
  const pillarBoost = pillars.map((_, i) => [1.35, 1.1, 1.25, 0.95, 0.8, 1.0][i % 6]!);
  const posts = [];
  const postCount = 64;
  for (let i = 0; i < postCount; i++) {
    const dayOffset = Math.floor(rand() * days) + 1;
    // Bias posting hours toward typical business hours, with some evening posts.
    const hour = [9, 10, 11, 12, 13, 15, 17, 18, 19, 20, 21][Math.floor(rand() * 11)]!;
    const publishedAt = new Date(today.getTime() - dayOffset * 86400_000 + hour * 3600_000 + Math.floor(rand() * 50) * 60_000);
    // Stored in UTC; demo hour is interpreted in IST (UTC+5:30) when analysed.
    publishedAt.setTime(publishedAt.getTime() - 330 * 60_000);
    const format = formats[Math.floor(rand() * formats.length)] ?? "post";
    const pIndex = pillars.length ? Math.floor(rand() * pillars.length) : -1;
    const quality = (HOUR_WEIGHT[hour]! * DAY_WEIGHT[new Date(publishedAt.getTime() + 330 * 60_000).getUTCDay()]! * (formatBoost[format] ?? 1) * (pIndex >= 0 ? pillarBoost[pIndex]! : 1)) * (0.6 + rand() * 0.8);
    const reach = Math.round(followers * 0.25 * quality * (rand() < 0.04 ? 3.2 : 1));
    const likes = Math.round(reach * (0.035 + rand() * 0.03) * Math.sqrt(quality));
    const isVideo = ["reel", "short", "video"].includes(format);
    posts.push({
      workspaceId: account.workspaceId,
      socialAccountId,
      contentPillarId: pIndex >= 0 ? pillars[pIndex]!.id : null,
      platformPostId: `demo-${account.id.slice(0, 8)}-${i}`,
      format,
      caption: demoCaption(CAPTIONS[Math.floor(rand() * CAPTIONS.length)]!, pIndex >= 0 ? pillars[pIndex]!.name : null, format, i),
      publishedAt,
      reach,
      impressions: Math.round(reach * 1.4),
      likes,
      comments: Math.round(likes * (0.04 + rand() * 0.08)),
      shares: Math.round(likes * (0.02 + rand() * 0.06)),
      saves: Math.round(likes * (0.03 + rand() * 0.1)),
      videoViews: isVideo ? Math.round(reach * (1.1 + rand() * 0.8)) : null,
      linkClicks: Math.round(reach * (0.002 + rand() * 0.006)),
      source: "demo",
    });
  }
  await db.platformPost.createMany({ data: posts });
  await db.socialAccount.update({ where: { id: socialAccountId }, data: { lastSyncAt: new Date(), lastError: null } });
}
