import "server-only";
import type { SocialAccount } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { appSecretProof, sha256 } from "@/lib/crypto";
import { stringList } from "@/lib/json";
import { getObject, objectSize, putObjectAt, temporaryPublicUrl, variantPath } from "@/lib/media";
import { safeProfileImage } from "@/lib/profile-image";
import { cutText } from "@/lib/utils";
import {
  addDaysKey, classifyGraphError, IG_INSIGHTS_SCOPE, IG_LIMITS, igFormat, igPostType, lastPtDays, metricValues, parseAssignedAccounts, parseCodeExchange,
  parseContainerStatus, parseIgTime, parseProfile, parseTokenInfo, parseTokenStatus, postStats, ptDateKey, ptMidnight, publishProblem, regainAccessMs, seriesByDay,
  tooFewFollowersForInsights, unixSeconds, type IgErrorKind, type IgMedia, type IgPublishState, type InsightRow, type MetaRenewal,
} from "@/lib/integrations/instagram-parse";

/**
 * Instagram API with Unified login (Facebook Login for Business with an Instagram configuration):
 * people sign in with Facebook or Instagram and share one or more Instagram professional accounts.
 * No Facebook Page is needed. Calls go to graph.facebook.com with the Instagram account's own ID
 * (with this token, /me is a "business integration system user", not the account).
 * Token exchange, profile, analytics import and publishing.
 * https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login
 */
const GRAPH = "https://graph.facebook.com";
const DAY = 86400_000;

export class InstagramError extends Error {
  /** retryAfterMs: how long to wait before trying again, when known. subcode: Meta's error_subcode. */
  constructor(
    message: string,
    public kind: IgErrorKind,
    public status: number,
    public code: number | null = null,
    public retryAfterMs: number | null = null,
    public subcode: number | null = null,
  ) {
    super(message);
  }
  get retryable() {
    return this.kind === "rate_limit" || this.kind === "server";
  }
}

type GraphError = { message?: string; code?: number; error_subcode?: number };

/**
 * One call to graph.facebook.com. GET sends the token in the query string, as Meta documents;
 * POST sends it with the other parameters in a form body (captions and media links can be long).
 * URLs are never logged.
 */
async function igRequest<T>(
  token: string,
  path: string,
  params: Record<string, string | number> = {},
  opts: { method?: "GET" | "POST"; versioned?: boolean; timeoutMs?: number; noToken?: boolean } = {},
): Promise<T> {
  const method = opts.method ?? "GET";
  const url = new URL(`${GRAPH}${opts.versioned === false ? "" : `/${env.INSTAGRAM_API_VERSION}`}${path}`);
  let body: URLSearchParams | undefined;
  if (method === "GET") {
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    if (!opts.noToken) url.searchParams.set("access_token", token);
  } else {
    body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) body.set(k, String(v));
    if (!opts.noToken) body.set("access_token", token);
  }
  let res: Response;
  try {
    res = await fetch(url, { method, body, signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000) });
  } catch {
    throw new InstagramError("Couldn't reach Instagram. We'll retry.", "server", 0);
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {}
  const e = (json as { error?: GraphError } | null)?.error;
  if (!res.ok || e) {
    const kind = classifyGraphError(res.status, e?.code);
    const detail = e?.message ? `: ${e.message.slice(0, 200)}` : "";
    const msg =
      kind === "auth" ? "Instagram rejected the access token. Reconnect the account."
      : kind === "permission" ? `Instagram denied access (a permission is missing)${detail}`
      : kind === "rate_limit" ? "Instagram rate limit reached. We'll retry later."
      : kind === "server" ? `Instagram is temporarily unavailable (${res.status}).`
      : `Instagram rejected the request (${res.status})${detail}`;
    throw new InstagramError(msg, kind, res.status, e?.code ?? null, kind === "rate_limit" ? regainAccessMs(res.headers) : null, e?.error_subcode ?? null);
  }
  return json as T;
}

const igGet = <T>(token: string, path: string, params: Record<string, string | number> = {}, versioned = true) => igRequest<T>(token, path, params, { versioned });

// ------------------------------------------------------------------ tokens and profile

/**
 * Exchanges the login code for the connection's token. A configuration issuing system-user tokens gives
 * one that by default never expires; one issuing user tokens gives a short-lived token, which is swapped
 * for a long-lived one (about 60 days). The permissions actually granted come from debug_token (the
 * exchange doesn't list them); if that check fails, the configuration's permissions are assumed.
 */
export async function exchangeInstagramCode(input: { code: string; redirectUri: string; clientId: string; clientSecret: string; fallbackScopes: string[] }) {
  const app = { client_id: input.clientId, client_secret: input.clientSecret };
  const short = parseCodeExchange(await igRequest<unknown>("", "/oauth/access_token", { ...app, redirect_uri: input.redirectUri, code: input.code }, { noToken: true }));
  // A configuration that issues *user* tokens gives a short-lived one (hours): swap it for a long-lived
  // one (about 60 days). System-user tokens can't be swapped; they're kept as they are.
  const long = await igRequest<unknown>("", "/oauth/access_token", { ...app, grant_type: "fb_exchange_token", fb_exchange_token: short.accessToken }, { noToken: true })
    .then((j) => parseCodeExchange(j))
    .catch(() => null);
  const token = long ?? short;
  const info = await igRequest<unknown>(`${input.clientId}|${input.clientSecret}`, "/debug_token", { input_token: token.accessToken })
    .then(parseTokenInfo)
    .catch(() => null);
  return {
    accessToken: token.accessToken,
    expiresAt: token.expiresAt ?? info?.expiresAt,
    scopes: info?.scopes.length ? info.scopes : input.fallbackScopes,
  };
}

/** Each call while renewing: renewing runs in the account's sync job, never in a publish. */
const RENEW_CALL_MS = 10_000;
/** How long a renewed token lasts when Meta doesn't say: the 60 days asked for. */
const RENEWED_TOKEN_MS = 60 * DAY;

const why = (err: unknown) => (err instanceof Error ? err.message : "unknown error");
const rejected: MetaRenewal = { kind: "rejected", message: "Instagram no longer accepts this connection. Reconnect the account to keep publishing and syncing." };

/**
 * A new token for a connection whose token expires. With Unified login it's a business integration
 * system user token: it never expires unless the login configuration was set to 60-day tokens. Such a
 * token gets a new 60-day one from Meta's system-user refresh, which needs only the app's ID and secret.
 * If that's refused, Meta's token management API, which the Unified login guide gives for refreshing,
 * makes one from the current token (that call needs business_management). A person's token
 * (configurations that issue user tokens) has no renewal: only signing in again replaces it, so it's
 * kept, and owners are warned before it lapses.
 * https://developers.facebook.com/docs/business-management-apis/system-users/install-apps-and-generate-tokens
 * https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business#bisu-token-api
 */
export async function renewInstagramToken(token: string, app: { clientId: string; clientSecret: string }, now = Date.now()): Promise<MetaRenewal> {
  const appToken = `${app.clientId}|${app.clientSecret}`;
  const check = (t: string) => igRequest<unknown>(appToken, "/debug_token", { input_token: t }, { timeoutMs: RENEW_CALL_MS }).then(parseTokenStatus);
  let status: Awaited<ReturnType<typeof check>>;
  try {
    status = await check(token);
  } catch (err) {
    return { kind: "failed", message: `Couldn't check the Instagram token: ${why(err)}` };
  }
  if (!status.valid) return rejected;
  // Meta says it doesn't expire after all: only the stored date changes.
  if (!status.expiresAt) return { kind: "renewed", accessToken: token, expiresAt: undefined };
  if (status.type !== "SYSTEM_USER") return { kind: "kept", reason: `Meta can't renew a ${status.type ?? "person's"} token without signing in again` };

  let fresh: { accessToken: string; expiresAt: Date | undefined } | null = null;
  let refused = "";
  try {
    const refresh = { client_id: app.clientId, client_secret: app.clientSecret, grant_type: "fb_exchange_token", set_token_expires_in_60_days: "true", fb_exchange_token: token };
    fresh = parseCodeExchange(await igRequest<unknown>("", "/oauth/access_token", refresh, { noToken: true, timeoutMs: RENEW_CALL_MS }), now);
  } catch (err) {
    refused = why(err);
  }
  if (!fresh) {
    try {
      // The token belongs to the business that connected: a new one is made from it, with the same
      // assets and permissions.
      const me = await igRequest<{ client_business_id?: unknown }>(token, "/me", { fields: "client_business_id" }, { timeoutMs: RENEW_CALL_MS });
      const business = typeof me.client_business_id === "string" || typeof me.client_business_id === "number" ? String(me.client_business_id) : "";
      if (!/^\d+$/.test(business)) return { kind: "failed", message: `Meta didn't renew the Instagram token: ${refused}` };
      const made = await igRequest<{ access_token?: unknown }>(
        token,
        `/${business}/system_user_access_tokens`,
        { appsecret_proof: appSecretProof(token, app.clientSecret), set_token_expires_in_60_days: "true" },
        { method: "POST", timeoutMs: RENEW_CALL_MS },
      );
      if (typeof made.access_token !== "string" || !made.access_token) return { kind: "failed", message: "Meta didn't return a new Instagram token." };
      fresh = { accessToken: made.access_token, expiresAt: undefined };
    } catch (err) {
      // These calls use the connection's own token: a refusal of it ends the connection.
      if (err instanceof InstagramError && err.kind === "auth") return rejected;
      return { kind: "failed", message: `Meta didn't renew the Instagram token: ${refused}; then ${why(err)}` };
    }
  }
  // When the new token expires, as Meta reports it; otherwise the 60 days asked for.
  const after = await check(fresh.accessToken).catch(() => null);
  if (after && !after.valid) return { kind: "failed", message: "Meta issued a new Instagram token that it doesn't accept." };
  return { kind: "renewed", accessToken: fresh.accessToken, expiresAt: after ? after.expiresAt : (fresh.expiresAt ?? new Date(now + RENEWED_TOKEN_MS)) };
}

const PROFILE_FIELDS = "id,username,name,profile_picture_url,followers_count";

/**
 * The Instagram accounts shared at sign-in, each with its profile. debug_token lists the accounts each
 * Instagram permission was granted for; /me/assigned_instagram_accounts is asked too, since either can
 * come back empty depending on how the business shared them.
 */
export async function fetchInstagramProfile(token: string, fallbackIds: string[] = fallbackAccountIds()) {
  const ids = await sharedAccountIds(token, fallbackIds);
  const out = [];
  for (const id of ids) {
    const p = parseProfile(await igGet<unknown>(token, `/${id}`, { fields: PROFILE_FIELDS }));
    out.push({ platformAccountId: p.userId, username: p.username, displayName: p.name ?? p.username, accountType: p.accountType, imageUrl: p.pictureUrl });
  }
  return out;
}

/**
 * Where Meta lists the Instagram accounts a Unified login token covers depends on the token type and
 * on how the business shared them, so each documented place is tried in turn until one has accounts:
 * the token check's granular permissions, the system user's assigned accounts, the business that
 * granted access (client_business_id), the businesses a person manages (user tokens with
 * business_management), Pages with a linked Instagram account, then INSTAGRAM_FALLBACK_ACCOUNT_IDS. Each step's outcome
 * (counts and error messages only, never tokens) is logged when nothing is found.
 */
/** INSTAGRAM_FALLBACK_ACCOUNT_IDS as a list of numeric IDs. */
export function fallbackAccountIds(raw = env.INSTAGRAM_FALLBACK_ACCOUNT_IDS): string[] {
  return [...new Set(raw.split(",").map((s) => s.trim()).filter((s) => /^\d+$/.test(s)))];
}

async function sharedAccountIds(token: string, fallbackIds: string[] = []): Promise<string[]> {
  const log: string[] = [];
  const ids = new Set<string>();
  const step = async (label: string, run: () => Promise<string[]>) => {
    if (ids.size) return;
    try {
      const found = await run();
      found.forEach((id) => ids.add(id));
      log.push(`${label}=${found.length}`);
    } catch (err) {
      log.push(`${label}=error(${(err as Error).message.slice(0, 120)})`);
    }
  };
  const rows = (json: unknown) => parseAssignedAccounts(json).map((a) => a.id);

  await step("debug_token", async () => {
    if (!env.META_APP_ID || !env.META_APP_SECRET) return [];
    const raw = await igRequest<unknown>(`${env.META_APP_ID}|${env.META_APP_SECRET}`, "/debug_token", { input_token: token });
    const data = raw && typeof raw === "object" && "data" in raw ? (raw as { data: Record<string, unknown> }).data : {};
    const granular = Array.isArray(data.granular_scopes) ? (data.granular_scopes as { scope?: string; target_ids?: unknown[] }[]) : [];
    log.push(`type=${String(data.type ?? "?")}`, `granular=${granular.map((g) => `${g.scope}:${g.target_ids?.length ?? "all"}`).join("|") || "none"}`);
    return parseTokenInfo(raw).instagramIds;
  });
  await step("assigned", async () => rows(await igGet<unknown>(token, "/me/assigned_instagram_accounts", { fields: "id,username" })));
  await step("me_instagram", async () => rows(await igGet<unknown>(token, "/me/instagram_accounts", { fields: "id,username" })));
  await step("business", async () => {
    const me = await igGet<{ client_business_id?: string }>(token, "/me", { fields: "id,client_business_id" });
    if (!me.client_business_id) return [];
    const owned = await igGet<unknown>(token, `/${me.client_business_id}/owned_instagram_accounts`, { fields: "id,username" }).then(rows).catch(() => [] as string[]);
    if (owned.length) return owned;
    return rows(await igGet<unknown>(token, `/${me.client_business_id}/instagram_accounts`, { fields: "id,username" }));
  });
  // User tokens with business_management: the Instagram accounts of the businesses the person manages.
  await step("my_businesses", async () => {
    const biz = await igGet<{ data?: { id?: string }[] }>(token, "/me/businesses", { fields: "id", limit: 25 });
    const found: string[] = [];
    for (const b of biz.data ?? []) {
      if (!b.id) continue;
      const owned = await igGet<unknown>(token, `/${b.id}/owned_instagram_accounts`, { fields: "id,username" }).then(rows).catch(() => [] as string[]);
      found.push(...(owned.length ? owned : await igGet<unknown>(token, `/${b.id}/instagram_accounts`, { fields: "id,username" }).then(rows).catch(() => [] as string[])));
    }
    return [...new Set(found)];
  });
  await step("pages", async () => {
    const pages = await igGet<{ data?: { instagram_business_account?: { id?: string } }[] }>(token, "/me/accounts", { fields: "instagram_business_account" });
    return (pages.data ?? []).map((p) => p.instagram_business_account?.id).filter((id): id is string => !!id);
  });
  // Last resort: when the Meta app and the Instagram account share a business portfolio, Meta lists
  // nothing above although the token can use the account. Try the configured IDs; Meta decides which
  // ones this token may read, and only those are added.
  if (fallbackIds.length) {
    await step("fallback", async () => {
      const readable: string[] = [];
      for (const id of fallbackIds) {
        if (await igGet<unknown>(token, `/${id}`, { fields: "id" }).then(() => true, () => false)) readable.push(id);
      }
      return readable;
    });
  }

  if (!ids.size) console.warn(`[instagram] no shared accounts found: ${log.join(" ")}`);
  return [...ids];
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
  const profile = parseProfile(await igGet<unknown>(token, `/${account.platformAccountId}`, { fields: PROFILE_FIELDS }));
  await db.socialAccount.update({
    where: { id: account.id },
    data: { username: profile.username, displayName: profile.name ?? profile.username, profileImageUrl: safeProfileImage(profile.pictureUrl, "instagram") ?? account.profileImageUrl },
  });

  // Posts and reels, newest first.
  const since = now.getTime() - 180 * DAY;
  const media: IgMedia[] = [];
  let after: string | undefined;
  for (let page = 0; page < 4 && media.length < MAX_POSTS; page++) {
    const res = await igGet<{ data?: IgMedia[]; paging?: { cursors?: { after?: string }; next?: string } }>(token, `/${account.platformAccountId}/media`, { fields: MEDIA_FIELDS, limit: 50, ...(after && { after }) });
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
      caption: cutText(m.caption ?? "", 280),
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
  let dailyNote: string | null = null;
  if (insightsOk) {
    try {
      // Reach comes as a daily series; 28 days per request keeps within Instagram's range limit.
      for (let i = 0; i < days.length; i += 28) {
        const chunk = days.slice(i, i + 28);
        const res = await igGet<{ data?: InsightRow[] }>(token, `/${account.platformAccountId}/insights`, {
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
        const res = await igGet<{ data?: InsightRow[] }>(token, `/${account.platformAccountId}/insights`, {
          metric: "views",
          period: "day",
          metric_type: "total_value",
          since: unixSeconds(ptMidnight(k)),
          until: unixSeconds(ptMidnight(addDaysKey(k, 1))),
        });
        const v = metricValues(res.data).views;
        if (v !== undefined) rows[k] = { ...rows[k], impressions: v };
      });
    } catch (err) {
      // Instagram shares account-level daily insights only for accounts with 100 or more followers, and
      // refuses them otherwise: for such an account, posts and the follower count still count as a
      // successful sync. Any other refusal (a missing permission, a changed metric), access problems, rate
      // limits and outages still fail it with Instagram's own reason (and are retried or reported as before).
      if (!(err instanceof InstagramError) || err.kind === "auth" || err.retryable || !tooFewFollowersForInsights(profile.followers, err.message)) throw err;
      dailyNote = "Daily reach and views aren't available from Instagram for this account yet: Instagram shares them for accounts with 100 or more followers. Posts and their results are imported.";
    }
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
    note: insightsOk ? dailyNote : "Posts imported with like and comment counts. Reconnect and allow insights to import reach and views.",
  };
}

// ------------------------------------------------------------------ publishing

/**
 * Publishing is a few steps: Instagram downloads each photo or video from a link into an upload
 * ("container"), videos are processed, then the upload is published. Each step is saved on the post
 * (IgPublishState), so a retry continues where the last attempt stopped. An upload can only be
 * published once, and a retry checks its status first, so a lost reply, or an error reported for a
 * post that did go live, never leads to a second post.
 * https://developers.facebook.com/docs/instagram-platform/content-publishing
 */
export type IgPublishMedia = {
  id: string;
  storagePath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
};

export type IgPublishInput = {
  account: SocialAccount;
  token: string;
  contentId: string;
  format: string;
  caption: string;
  altText?: string;
  media: IgPublishMedia[];
  state: IgPublishState | null;
  saveState: (state: IgPublishState | null) => Promise<void>;
  /**
   * Only find out whether an earlier attempt went live; never upload or publish anything now. For a post
   * whose run was held up for hours (the scheduler or the database was down): it mustn't go out late.
   */
  recoverOnly?: boolean;
};

export type IgPublishResult =
  | { kind: "published"; mediaId: string; url: string | null; recovered: boolean }
  /** Instagram is still processing a video: check again after retryInMs. */
  | { kind: "processing"; since: Date; retryInMs: number }
  /** recoverOnly: no earlier attempt went live, and nothing was sent. */
  | { kind: "not_published" };

/** Instagram asks for status checks about once a minute. */
const CHECK_AGAIN_MS = 60_000;
/** Longer than this and something's wrong with the video. */
const PROCESSING_LIMIT_MS = 30 * 60_000;
/** Instagram downloads photos straight away and videos within minutes; links last longer to be safe. */
const LINK_TTL_SECONDS = 2 * 3600;

/** Identifies what's being published; an upload made for an older version of the post is discarded. */
function publishFingerprint(input: IgPublishInput) {
  return sha256(JSON.stringify([input.account.id, input.format, input.caption, input.altText ?? "", input.media.map((m) => [m.id, m.storagePath, m.sizeBytes])])).slice(0, 32);
}

/**
 * A photo Instagram accepts: JPEG, at most 8 MB. Others are converted, and the copy is kept next to the
 * original. The original never changes, so a copy made by an earlier attempt is used again: converting
 * again would cost time, and every copy stored counts against the store's monthly uploads.
 */
async function instagramPhotoPath(m: IgPublishMedia): Promise<string> {
  if (m.mimeType === "image/jpeg" && m.sizeBytes <= IG_LIMITS.imageBytes) return m.storagePath;
  const copy = variantPath(m.storagePath, "ig", "jpg");
  const made = await objectSize(copy).catch(() => null);
  if (made && made <= IG_LIMITS.imageBytes) return copy;
  const fail = () => new InstagramError(`Couldn't convert “${m.fileName}” to a JPEG for Instagram. Upload it as a JPEG under 8 MB instead.`, "client", 0);
  let sharp: (typeof import("sharp"))["default"];
  try {
    sharp = (await import("sharp")).default;
  } catch {
    throw fail();
  }
  const input = await getObject(m.storagePath);
  let out: Buffer | null = null;
  try {
    for (const quality of [90, 80, 70]) {
      // GIFs become their first frame; transparent areas become white, as on Instagram.
      out = await sharp(input, { animated: false })
        .rotate()
        .resize({ width: IG_LIMITS.imageMaxWidth, withoutEnlargement: true })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      if (out.length <= IG_LIMITS.imageBytes) break;
    }
  } catch {
    throw fail();
  }
  if (!out || out.length > IG_LIMITS.imageBytes) throw fail();
  return putObjectAt(copy, out, "image/jpeg");
}

/** Turns a content-publishing error into one the job runner understands, or rethrows it. */
function publishingError(err: unknown): never {
  if (!(err instanceof InstagramError)) throw err;
  const p = publishProblem(err.subcode);
  if (!p) throw err;
  if (p.retry === "later") throw new InstagramError(`${p.message} RF Media will try again later.`, "rate_limit", err.status, err.code, p.waitMs ?? null, err.subcode);
  if (p.retry === "fresh" || p.retry === "ready") throw new InstagramError(`${p.message} RF Media will try again.`, "server", err.status, err.code, null, err.subcode);
  throw new InstagramError(p.message, "client", err.status, err.code, null, err.subcode);
}

async function createContainer(input: IgPublishInput, params: Record<string, string>): Promise<string> {
  try {
    const res = await igRequest<{ id?: string }>(input.token, `/${input.account.platformAccountId}/media`, params, { method: "POST", timeoutMs: 45_000 });
    if (!res.id) throw new InstagramError("Instagram didn't return an upload ID.", "server", 502);
    return res.id;
  } catch (err) {
    publishingError(err);
  }
}

async function containerStatus(token: string, id: string) {
  return parseContainerStatus(await igGet<unknown>(token, `/${id}`, { fields: "status_code,status" }));
}

/** The error for an upload Instagram couldn't process. */
function failedUpload(subcode: number | null): InstagramError {
  const p = publishProblem(subcode);
  if (p && p.retry !== "no") return new InstagramError(`${p.message} RF Media will try again.`, "server", 400, null, null, subcode);
  return new InstagramError(p?.message ?? "Instagram couldn't process this media. Check the photo or video meets Instagram's requirements, then try again.", "client", 400, null, null, subcode);
}

function isVideo(m: IgPublishMedia) {
  return m.mimeType.startsWith("video/");
}

async function itemParams(m: IgPublishMedia, extra: Record<string, string>): Promise<Record<string, string>> {
  if (isVideo(m)) return { video_url: await temporaryPublicUrl(m.storagePath, LINK_TTL_SECONDS), ...extra };
  return { image_url: await temporaryPublicUrl(await instagramPhotoPath(m), LINK_TTL_SECONDS), ...extra };
}

const altText = (input: IgPublishInput): Record<string, string> => (input.altText?.trim() ? { alt_text: cutText(input.altText.trim(), 1000) } : {});

/** Waits on uploads Instagram is still processing, or fails the attempt if one failed, expired or took far too long. */
async function checkProcessing(input: IgPublishInput, state: IgPublishState, ids: string[]): Promise<IgPublishResult | null> {
  // A few at a time, so checking a 20-item carousel stays well inside the scheduler's time limit.
  const statuses: Awaited<ReturnType<typeof containerStatus>>[] = new Array(ids.length);
  await eachLimit([...ids.keys()], 4, async (i) => {
    statuses[i] = await containerStatus(input.token, ids[i]!);
  });
  let pending = false;
  for (const st of statuses) {
    if (st.code === "ERROR" || st.code === "EXPIRED") {
      await input.saveState(null);
      throw st.code === "ERROR" ? failedUpload(st.subcode) : new InstagramError("Instagram's copy of the upload expired. RF Media will start again.", "server", 400);
    }
    if (st.code === "IN_PROGRESS") pending = true;
  }
  if (!pending) return null;
  const since = new Date(state.startedAt);
  if (Date.now() - since.getTime() > PROCESSING_LIMIT_MS) {
    await input.saveState(null);
    throw new InstagramError(
      "Instagram was still processing the video after 30 minutes. Check it's an MP4 or MOV with H.264 or HEVC video and AAC audio, under 300 MB, then try again.",
      "client",
      400,
    );
  }
  return { kind: "processing", since, retryInMs: CHECK_AGAIN_MS };
}

/** Asks Instagram to publish an upload that's ready, and returns the post's ID and link. */
async function publishContainer(input: IgPublishInput, state: IgPublishState): Promise<IgPublishResult> {
  const containerId = state.containerId!;
  const requested: IgPublishState = { ...state, publishRequestedAt: new Date().toISOString() };
  await input.saveState(requested);
  let mediaId: string;
  try {
    const res = await igRequest<{ id?: string }>(input.token, `/${input.account.platformAccountId}/media_publish`, { creation_id: containerId }, { method: "POST", timeoutMs: 45_000 });
    if (!res.id) throw new InstagramError("Instagram didn't confirm the post ID. RF Media will check before trying again.", "server", 502);
    mediaId = res.id;
  } catch (err) {
    if (err instanceof InstagramError) {
      const p = publishProblem(err.subcode);
      // Not processed yet: check again shortly, with the same upload.
      if (p?.retry === "ready") return { kind: "processing", since: new Date(state.startedAt), retryInMs: CHECK_AGAIN_MS };
      // Instagram says to make a new upload, but some of these errors (a server error, say) can come for a
      // post that did go live. The upload is kept and marked, so the next attempt checks it first.
      if (p?.retry === "fresh") await input.saveState({ ...requested, discard: true });
      // Refused until something is fixed (the post or the account): the next attempt starts a new upload.
      if (p?.retry === "no") await input.saveState(null);
    }
    // Anything else keeps the upload: the next attempt checks whether it was published after all.
    publishingError(err);
  }
  const url = await igGet<{ permalink?: string }>(input.token, `/${mediaId}`, { fields: "permalink" })
    .then((r) => (typeof r.permalink === "string" && r.permalink.startsWith("https://") ? r.permalink : null))
    .catch(() => null);
  return { kind: "published", mediaId, url, recovered: false };
}

/**
 * Instagram says the upload was published, but the reply never reached RF Media (a timeout, or a crash).
 * Finds the post among the latest ones by caption, or as the only new post since the attempt began.
 */
async function recoverPublished(input: IgPublishInput, state: IgPublishState): Promise<IgPublishResult> {
  const res = await igGet<{ data?: IgMedia[] }>(input.token, `/${input.account.platformAccountId}/media`, { fields: "id,caption,permalink,timestamp", limit: 10 });
  const since = new Date(state.startedAt).getTime() - 5 * 60_000;
  const recent = (res.data ?? []).filter((m) => m.id && (parseIgTime(m.timestamp)?.getTime() ?? 0) >= since);
  const norm = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const match = recent.find((m) => norm(m.caption) === norm(input.caption)) ?? (recent.length === 1 ? recent[0] : undefined);
  if (!match) {
    throw new InstagramError(
      "Instagram reports this post as published, but RF Media can't find it among your latest posts to link it. Check your Instagram profile before posting it again.",
      "client",
      200,
    );
  }
  return { kind: "published", mediaId: match.id, url: match.permalink?.startsWith("https://") ? match.permalink : null, recovered: true };
}

/**
 * What became of the upload an earlier attempt left. Instagram may drop an upload after saying to replace
 * it (state.discard). One that went live still reads as PUBLISHED, so an upload Instagram no longer knows
 * ("does not exist": code 100, subcode 33) never went live, and counts as expired.
 */
async function earlierUploadStatus(input: IgPublishInput, state: IgPublishState) {
  try {
    return await containerStatus(input.token, state.containerId!);
  } catch (err) {
    if (state.discard && err instanceof InstagramError && err.code === 100 && err.subcode === 33) return { code: "EXPIRED" as const, subcode: null };
    throw err;
  }
}

/**
 * Publishes one post: a photo, a reel (one video), or a carousel (2–20 photos and videos). Returns
 * "processing" while Instagram works on a video; the job runner calls again later with the saved state.
 */
export async function publishToInstagram(input: IgPublishInput): Promise<IgPublishResult> {
  const plan = igPostType(input.format, input.media);
  if ("error" in plan) throw new InstagramError(plan.error, "client", 400);
  const fingerprint = publishFingerprint(input);
  let state = input.state;

  // 1. An earlier attempt left an upload: find out what happened to it first.
  if (state?.containerId) {
    const st = await earlierUploadStatus(input, state);
    if (st.code === "PUBLISHED") return recoverPublished(input, state);
    // Held up too long to post now: the upload stays saved, so a new time checks it again first.
    if (input.recoverOnly) return { kind: "not_published" };
    if (st.code === null) {
      // Starting again could post twice if the earlier upload went live, so stop and ask.
      await input.saveState(null);
      throw new InstagramError("Instagram didn't say what happened to the earlier attempt. Check your Instagram profile, then retry if the post isn't there.", "client", 200);
    }
    // It didn't go live. A new upload is made if Instagram said so, the post has changed since, or it expired.
    if (state.discard || state.fingerprint !== fingerprint || st.code === "EXPIRED") state = null;
    else if (st.code === "ERROR") {
      // Reported once, then forgotten: retrying the same post afterwards starts a new upload.
      await input.saveState(null);
      throw failedUpload(st.subcode);
    } else if (st.code === "IN_PROGRESS") {
      return (await checkProcessing(input, state, [state.containerId])) ?? publishContainer(input, state);
    } else return publishContainer(input, state);
  } else if (state && state.fingerprint !== fingerprint) state = null;
  if (input.recoverOnly) return { kind: "not_published" };

  // 2. Create the upload(s).
  if (!state) state = { contentId: input.contentId, fingerprint, startedAt: new Date().toISOString() };

  if (plan.type === "carousel") {
    if (!state.children) {
      // A few at a time keeps a 20-item carousel well inside the scheduler's time limit; order is kept.
      const children: string[] = new Array(input.media.length);
      const firstPhoto = input.media.findIndex((m) => !isVideo(m));
      await eachLimit([...input.media.keys()], 4, async (i) => {
        const m = input.media[i]!;
        const extra: Record<string, string> = isVideo(m) ? { media_type: "VIDEO", is_carousel_item: "true" } : { is_carousel_item: "true", ...(i === firstPhoto ? altText(input) : {}) };
        children[i] = await createContainer(input, await itemParams(m, extra));
      });
      state = { ...state, children };
      await input.saveState(state);
    }
    // Every item must be ready before the carousel can be made: videos finish processing, and items an
    // earlier attempt saved may have expired (Instagram drops unused uploads after 24 hours), which
    // starts the post again with new ones.
    const waiting = await checkProcessing(input, state, state.children!);
    if (waiting) return waiting;
    state = { ...state, containerId: await createContainer(input, { media_type: "CAROUSEL", children: state.children!.join(","), caption: input.caption }) };
    await input.saveState(state);
    return publishContainer(input, state);
  }

  const m = input.media[0]!;
  const params = plan.type === "reel"
    ? await itemParams(m, { media_type: "REELS", caption: input.caption, share_to_feed: "true" })
    : await itemParams(m, { caption: input.caption, ...altText(input) });
  state = { ...state, containerId: await createContainer(input, params) };
  await input.saveState(state);
  if (plan.type === "reel") {
    const waiting = await checkProcessing(input, state, [state.containerId!]);
    if (waiting) return waiting;
  }
  return publishContainer(input, state);
}
