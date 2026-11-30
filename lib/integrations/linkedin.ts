import "server-only";
import { parseRetryAfter } from "@/lib/jobs/queue";
import type { SocialAccount } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { sha256 } from "@/lib/crypto";
import { mapLimit } from "@/lib/concurrency";
import { getObject } from "@/lib/media";
import { stringList } from "@/lib/json";
import { cutText } from "@/lib/utils";
import { publishClock, type PublishClock } from "@/lib/integrations/publish-clock";
import {
  authorUrn, backfillFollowers, buildPostBody, capabilitiesFromScopes, classifyStatus, duplicateOf, encodeUrn, inferFormat, liDateRange,
  mapShareStats, memberEntityParam, parseDaily, parseTotal, plainCommentary, type AnalyticsElement, type LiErrorKind, type LiPost,
  type LiPublishState, type ShareStats,
} from "@/lib/integrations/linkedin-parse";

const API = "https://api.linkedin.com";
const version = () => env.LINKEDIN_API_VERSION;

export class LinkedInError extends Error {
  /** retryAfterMs: how long LinkedIn asked us to wait (from Retry-After), when it said. */
  constructor(message: string, public kind: LiErrorKind, public status: number, public retryAfterMs: number | null = null) {
    super(message);
  }
  get retryable() {
    return this.kind === "rate_limit" || this.kind === "server";
  }
}

type Init = { method?: string; body?: unknown; restliMethod?: string; timeoutMs?: number };

/** Versioned REST call with LinkedIn's required headers. Returns parsed JSON (or null for 201/204) plus headers. */
export async function liRequest<T>(token: string, path: string, init: Init = {}): Promise<{ data: T; headers: Headers; status: number }> {
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "Linkedin-Version": version(),
      "X-Restli-Protocol-Version": "2.0.0",
      ...(init.body !== undefined && { "Content-Type": "application/json" }),
      ...(init.restliMethod && { "X-RestLi-Method": init.restliMethod }),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
  });
  if (!res.ok) {
    const kind = classifyStatus(res.status);
    let detail = "";
    try {
      const j = (await res.json()) as { message?: string };
      detail = j.message ? `: ${j.message}` : "";
    } catch {}
    const msg =
      kind === "auth" ? "LinkedIn rejected the access token. Reconnect the account."
      : kind === "permission" ? `LinkedIn denied access (missing permission or page role)${detail}`
      : kind === "rate_limit" ? "LinkedIn rate limit reached. We'll retry later."
      : kind === "server" ? `LinkedIn is temporarily unavailable (${res.status}).`
      : `LinkedIn rejected the request (${res.status})${detail}`;
    throw new LinkedInError(msg, kind, res.status, kind === "rate_limit" || kind === "server" ? parseRetryAfter(res.headers.get("retry-after")) : null);
  }
  const text = res.status === 204 ? "" : await res.text();
  return { data: (text ? JSON.parse(text) : null) as T, headers: res.headers, status: res.status };
}

// ------------------------------------------------------------------ account discovery

export type DiscoveredAccount = { platformAccountId: string; username: string; displayName: string; accountType: "member" | "organization"; imageUrl?: string | null };

export async function discoverAccounts(token: string, scopes: string[]): Promise<DiscoveredAccount[]> {
  const caps = capabilitiesFromScopes(scopes);
  const out: DiscoveredAccount[] = [];
  // OpenID userinfo lives on the unversioned v2 endpoint.
  const res = await fetch(`${API}/v2/userinfo`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new LinkedInError(`LinkedIn profile request failed (${res.status})`, classifyStatus(res.status), res.status);
  const me = (await res.json()) as { sub: string; name?: string; email?: string; picture?: string };
  out.push({ platformAccountId: me.sub, username: me.email ?? me.sub, displayName: me.name ?? "LinkedIn member", accountType: "member", imageUrl: me.picture ?? null });

  if (caps.organizations) {
    const acls = await liRequest<{ elements?: { organization?: string; organizationTarget?: string }[] }>(
      token,
      "/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED&count=100",
    );
    const orgUrns = [...new Set((acls.data.elements ?? []).map((e) => e.organization ?? e.organizationTarget).filter((u): u is string => !!u?.startsWith("urn:li:organization:")))];
    for (const urn of orgUrns) {
      const id = urn.split(":").pop()!;
      let name = `Company Page ${id}`;
      let vanity = id;
      try {
        const org = await liRequest<{ localizedName?: string; vanityName?: string }>(token, `/rest/organizations/${id}`);
        name = org.data.localizedName ?? name;
        vanity = org.data.vanityName ?? vanity;
      } catch {
        // Name lookup is cosmetic; keep the page connected even if it fails.
      }
      out.push({ platformAccountId: id, username: vanity, displayName: name, accountType: "organization" });
    }
  }
  return out;
}

// ------------------------------------------------------------------ analytics sync

export type SyncResult = { posts: number; days: number; note: string | null };

const DAY = 86400_000;
const utcMidnight = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

export async function syncLinkedInAccount(account: SocialAccount, token: string): Promise<SyncResult> {
  const caps = capabilitiesFromScopes(stringList(account.grantedScopes));
  if (account.accountType === "organization") {
    if (!caps.organizations) return { posts: 0, days: 0, note: "Company Page analytics need LinkedIn's Community Management API (rw_organization_admin)." };
    return syncOrganization(account, token, caps.readOrgPosts);
  }
  if (!caps.memberAnalytics) {
    return { posts: 0, days: 0, note: "Connected for publishing. Post analytics need LinkedIn approval for r_member_postAnalytics (Community Management API)." };
  }
  return syncMember(account, token);
}

/**
 * Saves one row per day. A day's follower count is written only when this sync has one: a day without it
 * (the follower fetch failed, or LinkedIn sent none) keeps the count saved by an earlier sync.
 */
async function upsertDaily(account: SocialAccount, rows: Record<string, { impressions?: number; reach?: number | null; engagements?: number; clicks?: number; followers?: number | null }>) {
  for (const [key, r] of Object.entries(rows)) {
    const date = new Date(`${key}T00:00:00Z`);
    const data = {
      impressions: r.impressions ?? null,
      reach: r.reach ?? null,
      engagements: r.engagements ?? null,
      linkClicks: r.clicks ?? null,
      source: "platform",
      fetchedAt: new Date(),
    };
    const followers = typeof r.followers === "number" ? r.followers : null;
    await db.accountMetricDaily.upsert({
      where: { socialAccountId_date: { socialAccountId: account.id, date } },
      create: { ...data, followers, workspaceId: account.workspaceId, socialAccountId: account.id, date },
      update: followers === null ? data : { ...data, followers },
    });
  }
}

/** Shown on the account when a sync couldn't update the follower numbers. */
const FOLLOWERS_KEPT = "LinkedIn didn't send follower numbers this time, so the earlier ones are kept.";

/** Personal profile: daily totals via `q=me`, per-post stats for posts we published (listing posts needs restricted r_member_social). */
async function syncMember(account: SocialAccount, token: string): Promise<SyncResult> {
  const end = utcMidnight(new Date());
  const start = new Date(end.getTime() - 90 * DAY);
  const range = liDateRange(start, end);
  const daily = async (metric: string) =>
    parseDaily((await liRequest<{ elements?: AnalyticsElement[] }>(token, `/rest/memberCreatorPostAnalytics?q=me&queryType=${metric}&aggregation=DAILY&dateRange=${range}`)).data.elements ?? []);
  const [impressions, reactions, comments, reshares] = await Promise.all([daily("IMPRESSION"), daily("REACTION"), daily("COMMENT"), daily("RESHARE")]);
  const days = new Set([...Object.keys(impressions), ...Object.keys(reactions), ...Object.keys(comments), ...Object.keys(reshares)]);
  const rows: Parameters<typeof upsertDaily>[1] = {};
  for (const d of days) rows[d] = { impressions: impressions[d] ?? 0, engagements: (reactions[d] ?? 0) + (comments[d] ?? 0) + (reshares[d] ?? 0) };
  await upsertDaily(account, rows);

  // Per-post totals for posts published through RF Media (we hold their URNs).
  const items = await db.contentItem.findMany({
    where: { socialAccountId: account.id, status: "published", platformPostId: { startsWith: "urn:li:" } },
    orderBy: { publishedAt: "desc" },
    take: 30,
  });
  for (const item of items) {
    const total = async (metric: string) =>
      parseTotal((await liRequest<{ elements?: AnalyticsElement[] }>(token, `/rest/memberCreatorPostAnalytics?q=entity&entity=${memberEntityParam(item.platformPostId!)}&queryType=${metric}&aggregation=TOTAL`)).data.elements ?? []);
    const [imp, reached, reac, com, resh] = await Promise.all(["IMPRESSION", "MEMBERS_REACHED", "REACTION", "COMMENT", "RESHARE"].map(total));
    await upsertPost(account, {
      platformPostId: item.platformPostId!,
      contentItemId: item.id,
      contentPillarId: item.contentPillarId,
      format: item.format,
      caption: item.title || item.hook || cutText(item.caption, 140),
      url: item.publishedUrl,
      publishedAt: item.publishedAt ?? item.updatedAt,
      reach: reached,
      impressions: imp,
      likes: reac,
      comments: com,
      shares: resh,
      linkClicks: null,
    });
  }
  return { posts: items.length, days: days.size, note: "Daily totals cover all your posts. Per-post results are available for posts published through RF Media." };
}

/** Company Page: list posts, lifetime per-post stats, daily stats and follower history. */
async function syncOrganization(account: SocialAccount, token: string, canListPosts: boolean): Promise<SyncResult> {
  const orgUrn = authorUrn(account);
  const end = utcMidnight(new Date());
  const start = new Date(end.getTime() - 90 * DAY);
  const interval = `(timeRange:(start:${start.getTime()},end:${end.getTime()}),timeGranularityType:DAY)`;

  // Daily share statistics (organic).
  const dailyStats = await liRequest<{ elements?: { timeRange?: { start: number }; totalShareStatistics?: ShareStats }[] }>(
    token,
    `/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${encodeUrn(orgUrn)}&timeIntervals=${interval}`,
  );
  const rows: Parameters<typeof upsertDaily>[1] = {};
  for (const el of dailyStats.data.elements ?? []) {
    if (!el.timeRange) continue;
    const key = new Date(el.timeRange.start).toISOString().slice(0, 10);
    const m = mapShareStats(el.totalShareStatistics);
    rows[key] = { impressions: m.impressions, reach: m.reach, engagements: m.likes + m.comments + m.shares, clicks: m.clicks };
  }

  // Followers: current total + daily net gains → history. Best effort: analytics still sync if this fails.
  // Only what LinkedIn really sent is saved. Without the total nothing is written, and without the daily
  // gains only the latest day is (the total is known, the days before it aren't: filling them in would
  // replace the saved history with a flat line). Days not written keep their saved counts (upsertDaily).
  let followersKept = false;
  const size = await liRequest<{ firstDegreeSize?: number }>(token, `/rest/networkSizes/${encodeUrn(orgUrn)}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`).catch(() => null);
  const total = size?.data?.firstDegreeSize;
  if (typeof total === "number" && Number.isFinite(total) && total >= 0) {
    const gains = await liRequest<{ elements?: { timeRange?: { start: number }; followerGains?: { organicFollowerGain?: number; paidFollowerGain?: number } }[] }>(
      token,
      `/rest/organizationalEntityFollowerStatistics?q=organizationalEntity&organizationalEntity=${encodeUrn(orgUrn)}&timeIntervals=${interval}`,
    ).catch(() => null);
    const byDay: Record<string, number> = {};
    for (const el of gains?.data?.elements ?? []) {
      if (typeof el.timeRange?.start !== "number") continue;
      byDay[new Date(el.timeRange.start).toISOString().slice(0, 10)] = (el.followerGains?.organicFollowerGain ?? 0) + (el.followerGains?.paidFollowerGain ?? 0);
    }
    const dayKeys = Array.from({ length: 90 }, (_, i) => new Date(start.getTime() + i * DAY).toISOString().slice(0, 10));
    const haveGains = Object.keys(byDay).length > 0;
    if (!haveGains) followersKept = true;
    const history = backfillFollowers(total, byDay, haveGains ? dayKeys : dayKeys.slice(-1));
    for (const [k, f] of Object.entries(history)) rows[k] = { ...(rows[k] ?? {}), followers: f };
  } else {
    followersKept = true;
  }
  await upsertDaily(account, rows);

  if (!canListPosts) return { posts: 0, days: Object.keys(rows).length, note: ["Per-post results need r_organization_social.", followersKept && FOLLOWERS_KEPT].filter(Boolean).join(" ") };

  // Recent posts (last 180 days, up to 200), newest first.
  const since = Date.now() - 180 * DAY;
  const posts: LiPost[] = [];
  for (let startAt = 0; startAt < 200; startAt += 50) {
    const page = await liRequest<{ elements?: LiPost[] }>(
      token,
      `/rest/posts?author=${encodeUrn(orgUrn)}&q=author&count=50&start=${startAt}&sortBy=CREATED`,
      { restliMethod: "FINDER" },
    );
    const els = page.data.elements ?? [];
    posts.push(...els.filter((p) => p.lifecycleState === "PUBLISHED" && !p.reshareContext));
    if (els.length < 50 || els.some((p) => (p.createdAt ?? 0) < since)) break;
  }
  const recent = posts.filter((p) => (p.publishedAt ?? p.createdAt ?? 0) >= since);

  // Lifetime stats per post, 20 per request. Posts missing from the response have no activity (all zero).
  const stats = new Map<string, ReturnType<typeof mapShareStats>>();
  for (let i = 0; i < recent.length; i += 20) {
    const batch = recent.slice(i, i + 20);
    const shares = batch.filter((p) => p.id.startsWith("urn:li:share:")).map((p) => encodeUrn(p.id));
    const ugc = batch.filter((p) => p.id.startsWith("urn:li:ugcPost:")).map((p) => encodeUrn(p.id));
    const q = [shares.length && `shares=List(${shares.join(",")})`, ugc.length && `ugcPosts=List(${ugc.join(",")})`].filter(Boolean).join("&");
    const res = await liRequest<{ elements?: { share?: string; ugcPost?: string; totalShareStatistics?: ShareStats }[] }>(
      token,
      `/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${encodeUrn(orgUrn)}&${q}`,
    );
    for (const el of res.data.elements ?? []) stats.set(el.share ?? el.ugcPost ?? "", mapShareStats(el.totalShareStatistics));
  }

  const ours = await db.contentItem.findMany({ where: { socialAccountId: account.id, platformPostId: { in: recent.map((p) => p.id) } }, select: { id: true, platformPostId: true, contentPillarId: true } });
  for (const p of recent) {
    const s = stats.get(p.id) ?? mapShareStats(undefined);
    const mine = ours.find((o) => o.platformPostId === p.id);
    await upsertPost(account, {
      platformPostId: p.id,
      contentItemId: mine?.id ?? null,
      contentPillarId: mine?.contentPillarId ?? null,
      format: inferFormat(p),
      caption: cutText(plainCommentary(p.commentary), 280),
      url: `https://www.linkedin.com/feed/update/${p.id}/`,
      publishedAt: new Date(p.publishedAt ?? p.createdAt ?? Date.now()),
      reach: s.reach,
      impressions: s.impressions,
      likes: s.likes,
      comments: s.comments,
      shares: s.shares,
      linkClicks: s.clicks,
    });
  }
  return { posts: recent.length, days: Object.keys(rows).length, note: followersKept ? FOLLOWERS_KEPT : null };
}

async function upsertPost(
  account: SocialAccount,
  p: {
    platformPostId: string; contentItemId: string | null; contentPillarId: string | null; format: string; caption: string; url: string | null;
    publishedAt: Date; reach: number | null; impressions: number; likes: number; comments: number; shares: number; linkClicks: number | null;
  },
) {
  const data = {
    contentItemId: p.contentItemId,
    format: p.format,
    caption: p.caption,
    url: p.url,
    publishedAt: p.publishedAt,
    reach: p.reach,
    impressions: p.impressions,
    likes: p.likes,
    comments: p.comments,
    shares: p.shares,
    saves: null,
    linkClicks: p.linkClicks,
    source: "platform",
    fetchedAt: new Date(),
    ...(p.contentPillarId && { contentPillarId: p.contentPillarId }),
  };
  await db.platformPost.upsert({
    where: { socialAccountId_platformPostId: { socialAccountId: account.id, platformPostId: p.platformPostId } },
    create: { ...data, workspaceId: account.workspaceId, socialAccountId: account.id, platformPostId: p.platformPostId },
    update: data,
  });
}

// ------------------------------------------------------------------ publishing

/**
 * Time limits for one publish, in milliseconds. The scheduler's job run is stopped after 60 seconds
 * (app/api/jobs/run) and publish jobs only start within its first 12 (PUBLISH_START_WINDOW_MS), so a
 * publish gets `publishMs` in all, and each call at most its own limit within what's left.
 */
export type LiTimeLimits = {
  publishMs: number;
  /** Small calls: starting an image upload, checking an image. */
  readMs: number;
  /** Sending one image's bytes. */
  uploadMs: number;
  /** The call that creates the post. Only started with all of this left, so LinkedIn's answer is never cut short. */
  postMs: number;
};

/** The limits every scheduled publish uses (tests pass shorter ones). */
export const LI_TIME_LIMITS: Readonly<LiTimeLimits> = Object.freeze({ publishMs: 45_000, readMs: 10_000, uploadMs: 30_000, postMs: 20_000 });

/** LinkedIn takes at most 20 images in one post. */
const MAX_IMAGES = 20;
/** Images uploaded at the same time, for a post with several. */
const IMAGE_UPLOADS_AT_ONCE = 4;

/**
 * Answers to the post call that don't say whether LinkedIn created the post: its gateway passed the post
 * on and then had no answer to give back. Like no answer at all, the post may be live.
 */
const UNKNOWN_OUTCOME = new Set([502, 504]);

/**
 * Connection errors that mean the post never left: the name didn't resolve, or LinkedIn's server refused
 * or never accepted the connection. Nothing reached LinkedIn, so the post can be retried as usual.
 */
const NEVER_CONNECTED = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"]);
const neverConnected = (err: unknown) => {
  const code = (err as { cause?: { code?: unknown } } | null)?.cause?.code;
  return typeof code === "string" && NEVER_CONNECTED.has(code);
};

const postUrl = (urn: string) => `https://www.linkedin.com/feed/update/${urn}/`;

/** Where the account's posts appear: a Company Page's on the Page, a member's on their profile. */
const where = (account: Pick<SocialAccount, "accountType">) => (account.accountType === "organization" ? "the LinkedIn Page" : "the LinkedIn profile");

const outOfTime = () => new LinkedInError("LinkedIn was slow to respond, so RF Media stopped this attempt before sending the post.", "server", 0);

/** The post was sent and LinkedIn's answer never came: it may be live, and LinkedIn doesn't let apps check a member's posts. */
const unconfirmed = (account: Pick<SocialAccount, "accountType">) =>
  new LinkedInError(
    `RF Media sent this post to LinkedIn but didn't get LinkedIn's confirmation, so it may already be on ${where(account)}. To avoid posting it twice, RF Media won't send it again by itself. Check ${where(account)} before retrying: if the post is there, mark it as published; if it isn't, retry.`,
    "unconfirmed",
    0,
  );

/** The post's current version: an edit to its text or images makes a new one, which earlier progress doesn't cover. */
function publishFingerprint(input: Pick<LinkedInPublishInput, "account" | "text" | "media">) {
  return sha256(JSON.stringify([input.account.id, input.text, input.media.map((m) => [m.storagePath, m.mimeType, m.altText ?? ""])])).slice(0, 32);
}

/**
 * What an earlier attempt at this post settles, before anything else is tried. A post LinkedIn confirmed
 * for this account is recorded (even after an edit: LinkedIn has it once, and never gets it twice). A
 * version sent and never confirmed stops for a person (the "unconfirmed" error). A run held up for hours
 * sends nothing new (not_published). Null: nothing is settled, so publish as usual.
 *
 * It needs no network call, so the adapter runs it before the account, route and token checks: those could
 * otherwise end the attempt (say, a token that expired meanwhile) without the warning that the post may be
 * live, and a person's Retry would then send it again.
 */
export function earlierAttempt(input: Pick<LinkedInPublishInput, "account" | "text" | "media" | "state" | "recoverOnly">): LinkedInPublishResult | null {
  const state = input.state;
  if (state?.postUrn && state.accountId === input.account.id) return { kind: "published", urn: state.postUrn, url: postUrl(state.postUrn), recovered: true };
  if (state?.sentAt && state.fingerprint === publishFingerprint(input)) throw unconfirmed(input.account);
  if (input.recoverOnly) return { kind: "not_published" };
  return null;
}

/**
 * Clears the "sent" note when the post certainly didn't go out (LinkedIn refused it, or it never left), so
 * a later attempt may send it. If that write fails twice, the attempt ends for a person instead, with an
 * accurate reason: retrying by itself would find the note and wrongly report the post as possibly live.
 */
async function clearSentNote(progress: LiPublishState, saveState: LinkedInPublishInput["saveState"], why: string) {
  for (let i = 0; i < 2; i++) {
    try {
      await saveState(progress);
      return;
    } catch (e) {
      console.warn("[linkedin] couldn't clear the sent note", progress.contentId, e instanceof Error ? e.message : e);
    }
  }
  throw new LinkedInError(`${why} RF Media couldn't record that, so it won't retry by itself: use Retry to send it.`, "client", 0);
}

/** Whether LinkedIn still has an image uploaded by an earlier attempt, ready to use. */
async function imageAvailable(token: string, urn: string, clock: PublishClock, limits: LiTimeLimits) {
  const timeoutMs = clock.timeoutFor(limits.readMs);
  const st = await liRequest<{ status?: string }>(token, `/rest/images/${encodeUrn(urn)}`, { timeoutMs }).catch(() => null);
  return st?.data.status === "AVAILABLE";
}

async function uploadImage(token: string, owner: string, asset: { storagePath: string; mimeType: string }, clock: PublishClock, limits: LiTimeLimits) {
  const init = await liRequest<{ value?: { uploadUrl?: string; image?: string } }>(token, "/rest/images?action=initializeUpload", {
    method: "POST",
    body: { initializeUploadRequest: { owner } },
    timeoutMs: clock.timeoutFor(limits.readMs),
  });
  const { uploadUrl, image } = init.data.value ?? {};
  if (!uploadUrl || !image) throw new LinkedInError("LinkedIn didn't return an image upload URL.", "server", 502);
  const bytes = await clock.within(getObject(asset.storagePath));
  const timeoutMs = clock.timeoutFor(limits.uploadMs);
  let put: Response;
  try {
    put = await fetch(uploadUrl, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": asset.mimeType },
      body: new Uint8Array(bytes),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    // Only an image went unanswered, not the post: the next attempt can upload it again.
    throw new LinkedInError("LinkedIn was slow to accept an image, so RF Media stopped this attempt before sending the post.", "server", 0);
  }
  if (!put.ok) throw new LinkedInError(`Image upload to LinkedIn failed (${put.status}).`, classifyStatus(put.status), put.status);
  // Wait briefly for processing so the post doesn't reference an unavailable image. When time runs out
  // first, the image is kept anyway: the next attempt checks it again before using it.
  for (let i = 0; i < 10; i++) {
    let pollMs: number;
    try {
      pollMs = clock.timeoutFor(limits.readMs);
    } catch {
      break;
    }
    const st = await liRequest<{ status?: string }>(token, `/rest/images/${encodeUrn(image)}`, { timeoutMs: pollMs }).catch(() => null);
    if (!st || st.data.status === "AVAILABLE") break;
    if (st.data.status === "PROCESSING_FAILED") throw new LinkedInError("LinkedIn couldn't process an image. Try a different file.", "client", 422);
    await new Promise((r) => setTimeout(r, 1000));
  }
  return image;
}

/**
 * Uploads the post's images, a few at a time, using again those LinkedIn already has for this version (an
 * image LinkedIn no longer has is uploaded again). What's done is saved even when an upload fails or time
 * runs out, so the next attempt carries on from there instead of starting over.
 */
async function uploadImages(
  token: string,
  owner: string,
  media: LinkedInPublishInput["media"],
  progress: LiPublishState,
  saveState: LinkedInPublishInput["saveState"],
  clock: PublishClock,
  limits: LiTimeLimits,
): Promise<string[]> {
  const before = JSON.stringify(progress.images);
  let failure: unknown = null;
  try {
    await mapLimit(media, IMAGE_UPLOADS_AT_ONCE, async (m, i) => {
      const had = progress.images[i];
      if (had && (await imageAvailable(token, had, clock, limits))) return;
      progress.images[i] = null;
      progress.images[i] = await uploadImage(token, owner, m, clock, limits);
    });
  } catch (err) {
    failure = err;
  }
  if (JSON.stringify(progress.images) !== before) await saveState(progress);
  if (failure) throw failure;
  return progress.images as string[];
}

export type LinkedInPublishInput = {
  account: SocialAccount;
  token: string;
  /** The post being published: progress saved for another post never applies. */
  contentId: string;
  text: string;
  media: { storagePath: string; mimeType: string; altText?: string }[];
  /** What earlier attempts at this post saved, if anything. */
  state: LiPublishState | null;
  saveState: (state: LiPublishState | null) => Promise<void>;
  /**
   * Only find out whether an earlier attempt went live; never send anything now. For a post whose run
   * was held up for hours (the scheduler or the database was down): it mustn't go out late.
   */
  recoverOnly?: boolean;
};

export type LinkedInPublishResult =
  | { kind: "published"; urn: string; url: string; recovered: boolean }
  /** recoverOnly: no earlier attempt sent the post, and nothing was sent now. */
  | { kind: "not_published" };

/**
 * Publishes a post and returns the platform-confirmed URN (from the x-restli-id header), never sending the
 * same post twice. The attempt is saved just before the post is sent, and LinkedIn's confirmation as soon
 * as it arrives. A retry (after an error, a run that was stopped, or a failed database write) then:
 * - records the post LinkedIn confirmed, if it did, instead of sending another;
 * - stops for a person to check the profile or Page, if the post was sent and never confirmed (no answer,
 *   a gateway error, or a run cut off while waiting): LinkedIn doesn't let apps list a member's posts, so
 *   RF Media can't look. Scheduling the failed post again (Retry) is that person's go-ahead to send it.
 * Anything that fails before the post is sent, a post that never left (no connection to LinkedIn), and
 * LinkedIn's refusals (4xx, 429, 500, 503) can be retried as usual.
 */
export async function publishToLinkedIn(input: LinkedInPublishInput, limits: LiTimeLimits = LI_TIME_LIMITS): Promise<LinkedInPublishResult> {
  // 1–3. What an earlier attempt settles: a confirmed post, a send never confirmed, or a run held up for hours.
  const settled = earlierAttempt(input);
  if (settled) return settled;
  const fingerprint = publishFingerprint(input);
  const earlier = input.state?.fingerprint === fingerprint && input.state.accountId === input.account.id ? input.state : null;

  const caps = capabilitiesFromScopes(stringList(input.account.grantedScopes));
  const isOrg = input.account.accountType === "organization";
  if (isOrg ? !caps.publishOrg : !caps.publishMember) {
    throw new LinkedInError(isOrg ? "Publishing to Company Pages needs the w_organization_social permission." : "Publishing needs the w_member_social permission. Reconnect the account.", "permission", 403);
  }
  // Never reached from the job runner: publishRouteFor (adapters) gives such a post a reminder instead.
  if (input.media.some((m) => !m.mimeType.startsWith("image/"))) {
    throw new LinkedInError("Video posts to LinkedIn use the reminder workflow for now.", "client", 400);
  }
  const clock = publishClock(limits.publishMs, outOfTime);
  const author = authorUrn(input.account);
  const media = input.media.slice(0, MAX_IMAGES);
  const progress: LiPublishState = { contentId: input.contentId, accountId: input.account.id, fingerprint, images: media.map((_, i) => earlier?.images[i] ?? null) };
  const images = await uploadImages(input.token, author, media, progress, input.saveState, clock, limits);

  // 4. Send only with time left to hear LinkedIn's whole answer, and record the attempt first: if the run
  // is stopped while waiting, the next attempt knows the post may be live.
  const timeoutMs = clock.wholeFor(limits.postMs);
  const sent: LiPublishState = { ...progress, sentAt: new Date().toISOString() };
  await input.saveState(sent);
  let res: Awaited<ReturnType<typeof liRequest<null>>>;
  try {
    res = await liRequest<null>(input.token, "/rest/posts", {
      method: "POST",
      body: buildPostBody({ author, text: input.text, images: images.map((urn, i) => ({ urn, altText: media[i]!.altText })) }),
      timeoutMs,
    });
  } catch (err) {
    // The connection never opened: nothing reached LinkedIn, so it's retried as usual.
    if (neverConnected(err)) {
      const why = "RF Media couldn't reach LinkedIn, so the post wasn't sent.";
      await clearSentNote(progress, input.saveState, why);
      throw new LinkedInError(why, "server", 0);
    }
    // No answer (a timeout or a dropped connection) or a gateway error: it may be live, and stays recorded as sent.
    if (!(err instanceof LinkedInError) || UNKNOWN_OUTCOME.has(err.status)) throw unconfirmed(input.account);
    // LinkedIn refused it: nothing went live, so a later attempt may send it (the images stay saved).
    await clearSentNote(progress, input.saveState, `LinkedIn refused this post (${err.status}), so it wasn't posted.`);
    const duplicate = err.status === 422 ? duplicateOf(err.message) : null;
    if (duplicate) {
      throw new LinkedInError(
        `LinkedIn refused this post as a duplicate of one already on ${where(input.account)}: ${postUrl(duplicate)} If that's this post, mark it as published. If not, change the text, then schedule it again.`,
        "client",
        422,
      );
    }
    throw err;
  }
  const urn = res.headers.get("x-restli-id");
  // Created, but without its ID: it's live, and RF Media can't link it. It stays recorded as sent, so it's never sent again.
  if (!urn) {
    throw new LinkedInError(
      `LinkedIn accepted the post but didn't confirm its ID, so RF Media can't link it. Check ${where(input.account)} before retrying: if the post is there, mark it as published.`,
      "unconfirmed",
      res.status,
    );
  }
  // Saved at once (tried twice): if the run stops before the job runner records the post, the retry records
  // it instead of sending another. If both writes fail, the next attempt finds only the "sent" note and stops
  // for a person; the log keeps the post's ID for them.
  for (let i = 0; i < 2; i++) {
    try {
      await input.saveState({ ...sent, postUrn: urn });
      break;
    } catch (e) {
      console.warn("[linkedin] couldn't save LinkedIn's confirmation", input.contentId, urn, e instanceof Error ? e.message : e);
    }
  }
  return { kind: "published", urn, url: postUrl(urn), recovered: false };
}
