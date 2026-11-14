import "server-only";
import { parseRetryAfter } from "@/lib/jobs/queue";
import type { SocialAccount } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { getObject } from "@/lib/media";
import { stringList } from "@/lib/json";
import { cutText } from "@/lib/utils";
import {
  authorUrn, backfillFollowers, buildPostBody, capabilitiesFromScopes, classifyStatus, encodeUrn, inferFormat, liDateRange,
  mapShareStats, memberEntityParam, parseDaily, parseTotal, plainCommentary, type AnalyticsElement, type LiErrorKind, type LiPost,
  type ShareStats,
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

async function upsertDaily(account: SocialAccount, rows: Record<string, { impressions?: number; reach?: number | null; engagements?: number; clicks?: number; followers?: number | null }>) {
  for (const [key, r] of Object.entries(rows)) {
    const date = new Date(`${key}T00:00:00Z`);
    const data = {
      impressions: r.impressions ?? null,
      reach: r.reach ?? null,
      engagements: r.engagements ?? null,
      linkClicks: r.clicks ?? null,
      followers: r.followers ?? null,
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

  // Followers: current total + daily net gains → history. Best effort; analytics still sync if this fails.
  try {
    const size = await liRequest<{ firstDegreeSize?: number }>(token, `/rest/networkSizes/${encodeUrn(orgUrn)}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`);
    const total = size.data.firstDegreeSize;
    if (typeof total === "number") {
      const gains = await liRequest<{ elements?: { timeRange?: { start: number }; followerGains?: { organicFollowerGain?: number; paidFollowerGain?: number } }[] }>(
        token,
        `/rest/organizationalEntityFollowerStatistics?q=organizationalEntity&organizationalEntity=${encodeUrn(orgUrn)}&timeIntervals=${interval}`,
      ).catch(() => ({ data: { elements: [] } }));
      const byDay: Record<string, number> = {};
      for (const el of gains.data.elements ?? []) {
        if (!el.timeRange) continue;
        byDay[new Date(el.timeRange.start).toISOString().slice(0, 10)] = (el.followerGains?.organicFollowerGain ?? 0) + (el.followerGains?.paidFollowerGain ?? 0);
      }
      const dayKeys = Array.from({ length: 90 }, (_, i) => new Date(start.getTime() + i * DAY).toISOString().slice(0, 10));
      const history = backfillFollowers(total, byDay, dayKeys);
      for (const [k, f] of Object.entries(history)) rows[k] = { ...(rows[k] ?? {}), followers: f };
    }
  } catch {}
  await upsertDaily(account, rows);

  if (!canListPosts) return { posts: 0, days: Object.keys(rows).length, note: "Per-post results need r_organization_social." };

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
  return { posts: recent.length, days: Object.keys(rows).length, note: null };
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

async function uploadImage(token: string, owner: string, asset: { storagePath: string; mimeType: string }) {
  const init = await liRequest<{ value?: { uploadUrl?: string; image?: string } }>(token, "/rest/images?action=initializeUpload", {
    method: "POST",
    body: { initializeUploadRequest: { owner } },
  });
  const { uploadUrl, image } = init.data.value ?? {};
  if (!uploadUrl || !image) throw new LinkedInError("LinkedIn didn't return an image upload URL.", "server", 502);
  const bytes = await getObject(asset.storagePath);
  const put = await fetch(uploadUrl, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": asset.mimeType },
    body: new Uint8Array(bytes),
    signal: AbortSignal.timeout(120_000),
  });
  if (!put.ok) throw new LinkedInError(`Image upload to LinkedIn failed (${put.status}).`, classifyStatus(put.status), put.status);
  // Wait briefly for processing so the post doesn't reference an unavailable image.
  for (let i = 0; i < 10; i++) {
    const st = await liRequest<{ status?: string }>(token, `/rest/images/${encodeUrn(image)}`).catch(() => null);
    if (!st || st.data.status === "AVAILABLE") break;
    if (st.data.status === "PROCESSING_FAILED") throw new LinkedInError("LinkedIn couldn't process an image. Try a different file.", "client", 422);
    await new Promise((r) => setTimeout(r, 1000));
  }
  return image;
}

export type LinkedInPublishInput = {
  account: SocialAccount;
  token: string;
  text: string;
  media: { storagePath: string; mimeType: string; altText?: string }[];
};

/**
 * Publishes a post and returns the platform-confirmed URN (from the x-restli-id header).
 * Errors before the post request is sent are safe to retry; a timeout or network failure after
 * sending is reported as "unconfirmed" so the job never blindly re-posts.
 */
export async function publishToLinkedIn(input: LinkedInPublishInput): Promise<{ urn: string; url: string }> {
  const caps = capabilitiesFromScopes(stringList(input.account.grantedScopes));
  const isOrg = input.account.accountType === "organization";
  if (isOrg ? !caps.publishOrg : !caps.publishMember) {
    throw new LinkedInError(isOrg ? "Publishing to Company Pages needs the w_organization_social permission." : "Publishing needs the w_member_social permission. Reconnect the account.", "permission", 403);
  }
  if (input.media.some((m) => !m.mimeType.startsWith("image/"))) {
    throw new LinkedInError("Video posts to LinkedIn use the reminder workflow for now.", "client", 400);
  }
  const author = authorUrn(input.account);
  const images = [];
  for (const m of input.media.slice(0, 20)) images.push({ urn: await uploadImage(input.token, author, m), altText: m.altText });

  let res: Awaited<ReturnType<typeof liRequest<null>>>;
  try {
    res = await liRequest<null>(input.token, "/rest/posts", { method: "POST", body: buildPostBody({ author, text: input.text, images }), timeoutMs: 45_000 });
  } catch (err) {
    if (err instanceof LinkedInError) throw err;
    throw new LinkedInError("No response from LinkedIn after sending the post. Check your LinkedIn feed before retrying to avoid a duplicate.", "client", 0);
  }
  const urn = res.headers.get("x-restli-id");
  if (!urn) throw new LinkedInError("LinkedIn did not confirm the post ID. Check your LinkedIn feed before retrying.", "client", res.status);
  return { urn, url: `https://www.linkedin.com/feed/update/${urn}/` };
}
