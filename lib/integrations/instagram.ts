import "server-only";
import type { SocialAccount } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { stringList } from "@/lib/json";
import { safeProfileImage } from "@/lib/profile-image";
import {
  addDaysKey, classifyGraphError, IG_INSIGHTS_SCOPE, igFormat, lastPtDays, metricValues, parseCodeExchange, parseIgTime, parseLongLivedToken,
  parseProfile, postStats, ptDateKey, ptMidnight, regainAccessMs, seriesByDay, unixSeconds, type IgErrorKind, type IgMedia, type InsightRow,
} from "@/lib/integrations/instagram-parse";

/**
 * Instagram API with Instagram Login (Business Login for Instagram): works with any Instagram
 * professional account, with no Facebook Page needed. Token exchange, profile and analytics import.
 * https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login
 */
const GRAPH = "https://graph.instagram.com";
const DAY = 86400_000;

export class InstagramError extends Error {
  /** retryAfterMs: how long Meta asked us to wait after a rate limit, when it said. */
  constructor(message: string, public kind: IgErrorKind, public status: number, public code: number | null = null, public retryAfterMs: number | null = null) {
    super(message);
  }
  get retryable() {
    return this.kind === "rate_limit" || this.kind === "server";
  }
}

/** GET on graph.instagram.com. The token goes in the query string, as Meta documents; URLs are never logged. */
async function igGet<T>(token: string, path: string, params: Record<string, string | number> = {}, versioned = true): Promise<T> {
  const url = new URL(`${GRAPH}${versioned ? `/${env.INSTAGRAM_API_VERSION}` : ""}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  url.searchParams.set("access_token", token);
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new InstagramError("Couldn't reach Instagram. We'll retry.", "server", 0);
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {}
  const e = (json as { error?: { message?: string; code?: number } } | null)?.error;
  if (!res.ok || e) {
    const kind = classifyGraphError(res.status, e?.code);
    const detail = e?.message ? `: ${e.message.slice(0, 200)}` : "";
    const msg =
      kind === "auth" ? "Instagram rejected the access token. Reconnect the account."
      : kind === "permission" ? `Instagram denied access (a permission is missing)${detail}`
      : kind === "rate_limit" ? "Instagram rate limit reached. We'll retry later."
      : kind === "server" ? `Instagram is temporarily unavailable (${res.status}).`
      : `Instagram rejected the request (${res.status})${detail}`;
    throw new InstagramError(msg, kind, res.status, e?.code ?? null, kind === "rate_limit" ? regainAccessMs(res.headers) : null);
  }
  return json as T;
}

// ------------------------------------------------------------------ tokens and profile

/**
 * Exchanges the login code for a short-lived token (1 hour), then right away for a long-lived one
 * (60 days, renewable). A connection that only had the 1-hour token would stop working the same day,
 * so a failed second step fails the connection.
 */
export async function exchangeInstagramCode(input: { code: string; redirectUri: string; clientId: string; clientSecret: string }) {
  const body = new URLSearchParams({
    client_id: input.clientId,
    client_secret: input.clientSecret,
    grant_type: "authorization_code",
    redirect_uri: input.redirectUri,
    code: input.code,
  });
  const res = await fetch("https://api.instagram.com/oauth/access_token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Instagram code exchange failed (${res.status})`);
  const short = parseCodeExchange(await res.json());
  const long = parseLongLivedToken(await igGet<unknown>(short.accessToken, "/access_token", { grant_type: "ig_exchange_token", client_secret: input.clientSecret }, false));
  return { accessToken: long.accessToken, expiresAt: long.expiresAt, scopes: short.permissions };
}

/** Renews a long-lived token for another 60 days (it must be at least 24 hours old and unexpired). */
export async function refreshInstagramToken(token: string) {
  return parseLongLivedToken(await igGet<unknown>(token, "/refresh_access_token", { grant_type: "ig_refresh_token" }, false));
}

const PROFILE_FIELDS = "user_id,username,name,account_type,profile_picture_url,followers_count";

export async function fetchInstagramProfile(token: string) {
  const p = parseProfile(await igGet<unknown>(token, "/me", { fields: PROFILE_FIELDS }));
  return [{ platformAccountId: p.userId, username: p.username, displayName: p.name ?? p.username, accountType: p.accountType, imageUrl: p.pictureUrl }];
}

// ------------------------------------------------------------------ analytics import

export type IgSyncResult = { posts: number; days: number; note: string | null };

const MEDIA_FIELDS = "id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count";
/** Metrics available on both feed posts and reels. Older posts may lack views, so there's a fallback set. */
const POST_METRICS = ["reach,views,likes,comments,saved,shares", "reach,likes,comments,saved,shares"];
const MAX_POSTS = 100;

/** Runs `fn` over `items`, at most `limit` at a time. */
async function eachLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]!);
    }),
  );
}

async function mediaInsights(token: string, id: string): Promise<Record<string, number> | null> {
  for (const metric of POST_METRICS) {
    try {
      return metricValues((await igGet<{ data?: InsightRow[] }>(token, `/${id}/insights`, { metric })).data);
    } catch (err) {
      // A metric this post doesn't support (e.g. posted before the account went professional): try fewer.
      if (err instanceof InstagramError && err.kind === "client") continue;
      throw err;
    }
  }
  return null;
}

type DayRow = { reach?: number; impressions?: number; followers?: number };

/** Writes only the fields given, so a partial refresh never blanks a day's other numbers. */
async function upsertDays(account: SocialAccount, rows: Record<string, DayRow>) {
  for (const [key, r] of Object.entries(rows)) {
    const date = new Date(`${key}T00:00:00Z`);
    const data = {
      ...(r.reach !== undefined && { reach: r.reach }),
      ...(r.impressions !== undefined && { impressions: r.impressions }),
      ...(r.followers !== undefined && { followers: r.followers }),
      source: "platform",
      fetchedAt: new Date(),
    };
    await db.accountMetricDaily.upsert({
      where: { socialAccountId_date: { socialAccountId: account.id, date } },
      create: { ...data, workspaceId: account.workspaceId, socialAccountId: account.id, date },
      update: data,
    });
  }
}

/**
 * Imports the profile, posts and reels from the last 180 days with their results, and daily reach,
 * views and follower count. Stories are skipped: Instagram keeps their stats for only 24 hours.
 */
export async function syncInstagramAccount(account: SocialAccount, token: string, now = new Date()): Promise<IgSyncResult> {
  const insightsOk = stringList(account.grantedScopes).includes(IG_INSIGHTS_SCOPE);

  // Profile: name and picture (Instagram's picture links expire, so they're refreshed) and today's followers.
  const profile = parseProfile(await igGet<unknown>(token, "/me", { fields: PROFILE_FIELDS }));
  await db.socialAccount.update({
    where: { id: account.id },
    data: { username: profile.username, displayName: profile.name ?? profile.username, profileImageUrl: safeProfileImage(profile.pictureUrl, "instagram") ?? account.profileImageUrl },
  });

  // Posts and reels, newest first.
  const since = now.getTime() - 180 * DAY;
  const media: IgMedia[] = [];
  let after: string | undefined;
  for (let page = 0; page < 4 && media.length < MAX_POSTS; page++) {
    const res = await igGet<{ data?: IgMedia[]; paging?: { cursors?: { after?: string }; next?: string } }>(token, "/me/media", { fields: MEDIA_FIELDS, limit: 50, ...(after && { after }) });
    const rows = res.data ?? [];
    media.push(...rows);
    after = res.paging?.next ? res.paging.cursors?.after : undefined;
    if (!after || !rows.length || rows.some((m) => (parseIgTime(m.timestamp)?.getTime() ?? 0) < since)) break;
  }
  const recent = media
    .filter((m) => m.id && m.media_product_type !== "STORY" && (parseIgTime(m.timestamp)?.getTime() ?? 0) >= since)
    .slice(0, MAX_POSTS);

  // Results per post. Older posts barely change, so after the first import only the last 45 days refresh.
  const known = new Set((await db.platformPost.findMany({ where: { socialAccountId: account.id }, select: { platformPostId: true } })).map((p) => p.platformPostId));
  const ours = await db.contentItem.findMany({
    where: { socialAccountId: account.id, platformPostId: { in: recent.map((m) => m.id) } },
    select: { id: true, platformPostId: true, contentPillarId: true },
  });
  const todo = recent.filter((m) => !known.has(m.id) || parseIgTime(m.timestamp)!.getTime() >= now.getTime() - 45 * DAY);
  await eachLimit(todo, 5, async (m) => {
    const stats = postStats(m, insightsOk ? await mediaInsights(token, m.id) : null);
    const mine = ours.find((o) => o.platformPostId === m.id);
    const data = {
      contentItemId: mine?.id ?? null,
      format: igFormat(m),
      caption: (m.caption ?? "").slice(0, 280),
      url: m.permalink ?? null,
      publishedAt: parseIgTime(m.timestamp)!,
      ...stats,
      linkClicks: null,
      source: "platform",
      fetchedAt: new Date(),
      ...(mine?.contentPillarId && { contentPillarId: mine.contentPillarId }),
    };
    await db.platformPost.upsert({
      where: { socialAccountId_platformPostId: { socialAccountId: account.id, platformPostId: m.id } },
      create: { ...data, workspaceId: account.workspaceId, socialAccountId: account.id, platformPostId: m.id },
      update: data,
    });
  });

  // Daily results, in Instagram's Pacific-time days.
  const days = lastPtDays(90, now);
  const rows: Record<string, DayRow> = {};
  if (insightsOk) {
    // Reach comes as a daily series; 28 days per request keeps within Instagram's range limit.
    for (let i = 0; i < days.length; i += 28) {
      const chunk = days.slice(i, i + 28);
      const res = await igGet<{ data?: InsightRow[] }>(token, "/me/insights", {
        metric: "reach",
        period: "day",
        metric_type: "time_series",
        since: unixSeconds(ptMidnight(chunk[0]!)),
        until: unixSeconds(ptMidnight(addDaysKey(chunk[chunk.length - 1]!, 1))),
      });
      for (const [k, v] of Object.entries(seriesByDay(res.data, "reach"))) if (chunk.includes(k)) rows[k] = { ...rows[k], reach: v };
    }
    // Views only come as totals, so it's one request per day. Stored days are skipped, except the last
    // three, which Instagram may still revise (its numbers can lag by up to 48 hours).
    const stored = await db.accountMetricDaily.findMany({
      where: { socialAccountId: account.id, date: { gte: new Date(`${days[0]}T00:00:00Z`) }, impressions: { not: null } },
      select: { date: true },
    });
    const have = new Set(stored.map((r) => r.date.toISOString().slice(0, 10)));
    const latest = new Set(days.slice(-3));
    await eachLimit(days.filter((k) => !have.has(k) || latest.has(k)), 6, async (k) => {
      const res = await igGet<{ data?: InsightRow[] }>(token, "/me/insights", {
        metric: "views",
        period: "day",
        metric_type: "total_value",
        since: unixSeconds(ptMidnight(k)),
        until: unixSeconds(ptMidnight(addDaysKey(k, 1))),
      });
      const v = metricValues(res.data).views;
      if (v !== undefined) rows[k] = { ...rows[k], impressions: v };
    });
  }
  // Instagram reports only today's follower count, so the history builds up one day per sync.
  if (profile.followers !== null) {
    const today = ptDateKey(now);
    rows[today] = { ...rows[today], followers: profile.followers };
  }
  await upsertDays(account, rows);

  return {
    posts: todo.length,
    days: Object.keys(rows).length,
    note: insightsOk ? null : "Posts imported with like and comment counts. Reconnect and allow insights to import reach and views.",
  };
}
