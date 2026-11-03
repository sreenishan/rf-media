/**
 * Pure LinkedIn helpers (no I/O) — request building and response parsing for the
 * versioned REST API (https://learn.microsoft.com/linkedin/marketing/). Unit-tested.
 */

export type LinkedInProduct = "share" | "member_analytics" | "community";

/** OAuth scopes per LinkedIn developer product. Only request what the app has been granted. */
export const LINKEDIN_PRODUCT_SCOPES: Record<LinkedInProduct, { scope: string; reason: string }[]> = {
  share: [
    { scope: "openid", reason: "Sign in with LinkedIn to identify the member" },
    { scope: "profile", reason: "Read your name to label the account" },
    { scope: "email", reason: "Read your email to label the account" },
    { scope: "w_member_social", reason: "Publish posts you schedule and approve on your profile" },
  ],
  member_analytics: [{ scope: "r_member_postAnalytics", reason: "Read impressions, reach, reactions and comments on your posts" }],
  community: [
    { scope: "rw_organization_admin", reason: "Find Company Pages you administer and read their analytics" },
    { scope: "r_organization_social", reason: "Read your Company Pages' posts" },
    { scope: "w_organization_social", reason: "Publish posts you schedule and approve on your Company Pages" },
  ],
};

export function parseProducts(raw: string | undefined): LinkedInProduct[] {
  const list = (raw ?? "share")
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is LinkedInProduct => s in LINKEDIN_PRODUCT_SCOPES);
  return list.includes("share") ? list : ["share", ...list];
}

export function scopesForProducts(products: LinkedInProduct[]) {
  const seen = new Set<string>();
  return products.flatMap((p) => LINKEDIN_PRODUCT_SCOPES[p]).filter((s) => !seen.has(s.scope) && seen.add(s.scope));
}

export type Capabilities = { publishMember: boolean; memberAnalytics: boolean; organizations: boolean; publishOrg: boolean; readOrgPosts: boolean };

export function capabilitiesFromScopes(scopes: string[]): Capabilities {
  const has = (s: string) => scopes.includes(s);
  return {
    publishMember: has("w_member_social"),
    memberAnalytics: has("r_member_postAnalytics"),
    organizations: has("rw_organization_admin") || has("r_organization_admin"),
    publishOrg: has("w_organization_social"),
    readOrgPosts: has("r_organization_social"),
  };
}

/** Rest.li 2.0 date range: (start:(day:4,month:5,year:2024),end:(day:6,month:5,year:2024)) — UTC dates, end exclusive. */
export function liDateRange(from: Date, to: Date) {
  const d = (x: Date) => `(day:${x.getUTCDate()},month:${x.getUTCMonth() + 1},year:${x.getUTCFullYear()})`;
  return `(start:${d(from)},end:${d(to)})`;
}

export function encodeUrn(urn: string) {
  return encodeURIComponent(urn);
}

/** `metricType` is a plain string from version 202605, an object union before that. */
export function metricTypeOf(el: { metricType?: unknown }): string | null {
  const m = el.metricType;
  if (typeof m === "string") return m;
  if (m && typeof m === "object") {
    const v = Object.values(m as Record<string, unknown>)[0];
    return typeof v === "string" ? v : null;
  }
  return null;
}

type LiDate = { year: number; month: number; day: number };
export type AnalyticsElement = { count?: number; metricType?: unknown; dateRange?: { start?: LiDate; end?: LiDate } };

const dateKeyOf = (d: LiDate) => `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;

/** DAILY aggregation → { "YYYY-MM-DD": count } keyed by each element's start date. */
export function parseDaily(elements: AnalyticsElement[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const el of elements) {
    if (!el.dateRange?.start || typeof el.count !== "number") continue;
    const key = dateKeyOf(el.dateRange.start);
    out[key] = (out[key] ?? 0) + el.count;
  }
  return out;
}

/** TOTAL aggregation → single count (0 when LinkedIn returns no element). */
export function parseTotal(elements: AnalyticsElement[]): number {
  return elements.reduce((s, el) => s + (typeof el.count === "number" ? el.count : 0), 0);
}

/** memberCreatorPostAnalytics `entity` param: (share:urn%3Ali%3Ashare%3A123) or (ugc:urn%3Ali%3AugcPost%3A123). */
export function memberEntityParam(postUrn: string) {
  const kind = postUrn.startsWith("urn:li:ugcPost:") ? "ugc" : "share";
  return `(${kind}:${encodeUrn(postUrn)})`;
}

export type LiPost = {
  id: string;
  author?: string;
  commentary?: string;
  createdAt?: number;
  publishedAt?: number;
  lifecycleState?: string;
  content?: { media?: { id?: string }; multiImage?: unknown; article?: unknown; poll?: unknown };
  reshareContext?: unknown;
};

/** Map a LinkedIn post's content to our format vocabulary. */
export function inferFormat(post: LiPost): "post" | "video" | "carousel" | "article" {
  const c = post.content ?? {};
  if (c.multiImage) return "carousel";
  if (c.article) return "article";
  const mediaId = c.media?.id ?? "";
  if (mediaId.startsWith("urn:li:video:")) return "video";
  if (mediaId.startsWith("urn:li:document:")) return "carousel";
  return "post";
}

/** LinkedIn's "little" text format escapes reserved characters and templates hashtags: {hashtag|\#|coding}. */
export function plainCommentary(text: string | undefined) {
  return (text ?? "")
    .replace(/\{hashtag\|\\?#\|([^}]+)\}/g, "#$1")
    .replace(/@\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\\([\\|{}@\[\]()<>#*_~])/g, "$1");
}

/** Escape reserved characters for the "little" text format when publishing. Hashtags stay as plain #tags. */
export function toLittleText(text: string) {
  return text.replace(/([\\|{}@\[\]()<>*_~])/g, "\\$1");
}

export type ShareStats = {
  impressionCount?: number;
  uniqueImpressionsCount?: number;
  uniqueImpressionsCounts?: number;
  clickCount?: number;
  likeCount?: number;
  commentCount?: number;
  shareCount?: number;
};

export function mapShareStats(s: ShareStats | undefined) {
  if (!s) return { impressions: 0, reach: null as number | null, likes: 0, comments: 0, shares: 0, clicks: 0 };
  const unique = s.uniqueImpressionsCount ?? s.uniqueImpressionsCounts;
  return {
    impressions: s.impressionCount ?? 0,
    reach: typeof unique === "number" ? unique : null,
    // Organic likes can be negative (sponsored like later removed); clamp at 0.
    likes: Math.max(0, s.likeCount ?? 0),
    comments: s.commentCount ?? 0,
    shares: s.shareCount ?? 0,
    clicks: s.clickCount ?? 0,
  };
}

/** Body for POST /rest/posts. Images must already be uploaded (urn:li:image:…). */
export function buildPostBody(input: { author: string; text: string; images?: { urn: string; altText?: string }[] }) {
  const images = input.images ?? [];
  return {
    author: input.author,
    commentary: toLittleText(input.text),
    visibility: "PUBLIC",
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: false,
    ...(images.length === 1 && { content: { media: { id: images[0]!.urn, ...(images[0]!.altText && { altText: images[0]!.altText }) } } }),
    ...(images.length > 1 && { content: { multiImage: { images: images.map((i) => ({ id: i.urn, ...(i.altText && { altText: i.altText }) })) } } }),
  };
}

export function authorUrn(account: { accountType: string; platformAccountId: string }) {
  return account.accountType === "organization" ? `urn:li:organization:${account.platformAccountId}` : `urn:li:person:${account.platformAccountId}`;
}

export type LiErrorKind = "auth" | "permission" | "rate_limit" | "server" | "client";

export function classifyStatus(status: number): LiErrorKind {
  if (status === 401) return "auth";
  if (status === 403) return "permission";
  if (status === 429) return "rate_limit";
  if (status >= 500) return "server";
  return "client";
}

/** Followers per day reconstructed backwards from today's total and daily net gains. */
export function backfillFollowers(currentTotal: number, gainsByDay: Record<string, number>, days: string[]) {
  const sorted = [...days].sort();
  const out: Record<string, number> = {};
  let running = currentTotal;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const day = sorted[i]!;
    out[day] = running;
    running -= gainsByDay[day] ?? 0;
  }
  return out;
}
