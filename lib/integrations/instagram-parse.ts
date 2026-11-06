/**
 * Pure Instagram helpers (no I/O) for the Instagram API with Instagram Login (graph.instagram.com):
 * token and profile parsing, insights mapping and the Pacific-time days Instagram reports in.
 * Docs: https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login
 * Unit-tested in tests/instagram.test.ts.
 */

/** Needed for reach, views and other insights. Without it only posts and like/comment counts import. */
export const IG_INSIGHTS_SCOPE = "instagram_business_manage_insights";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Some Instagram responses wrap the object in `data: [ … ]`; others return it flat. */
function unwrap(json: unknown): Obj | null {
  if (isObj(json) && Array.isArray(json.data)) return isObj(json.data[0]) ? json.data[0] : null;
  return isObj(json) ? json : null;
}

export function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && /^\d+$/.test(v)) return Number(v);
  return null;
}

// ------------------------------------------------------------------ tokens and profile

/** The code exchange's short-lived token (valid 1 hour) and the permissions the person granted. */
export function parseCodeExchange(json: unknown): { accessToken: string; permissions: string[] } {
  const row = unwrap(json);
  if (!row || typeof row.access_token !== "string" || !row.access_token) throw new Error("Instagram didn't return an access token.");
  const raw = row.permissions;
  const list = Array.isArray(raw) ? raw.map(String) : typeof raw === "string" ? raw.split(",") : [];
  return { accessToken: row.access_token, permissions: list.map((s) => s.trim()).filter(Boolean) };
}

/** A long-lived token (60 days), from the exchange or a refresh. */
export function parseLongLivedToken(json: unknown, now = Date.now()): { accessToken: string; expiresAt: Date | undefined } {
  const row = unwrap(json);
  if (!row || typeof row.access_token !== "string" || !row.access_token) throw new Error("Instagram didn't return a long-lived access token.");
  const secs = num(row.expires_in);
  return { accessToken: row.access_token, expiresAt: secs ? new Date(now + secs * 1000) : undefined };
}

export type IgProfile = { userId: string; username: string; name: string | null; accountType: string; pictureUrl: string | null; followers: number | null };

/** `user_id` is the professional account's ID (used for its media and in webhooks); `id` is app-scoped. */
export function parseProfile(json: unknown): IgProfile {
  const row = unwrap(json);
  const userId = row && (typeof row.user_id === "string" || typeof row.user_id === "number") ? String(row.user_id) : row && typeof row.id === "string" ? row.id : null;
  if (!row || !userId || typeof row.username !== "string") throw new Error("Instagram didn't return the account's profile.");
  const type = typeof row.account_type === "string" ? row.account_type.toLowerCase() : "business";
  return {
    userId,
    username: row.username,
    name: typeof row.name === "string" && row.name.trim() ? row.name.trim() : null,
    accountType: type === "media_creator" ? "creator" : type,
    pictureUrl: typeof row.profile_picture_url === "string" ? row.profile_picture_url : null,
    followers: num(row.followers_count),
  };
}

// ------------------------------------------------------------------ media

export type IgMedia = {
  id: string;
  caption?: string;
  media_type?: string;
  media_product_type?: string;
  permalink?: string;
  timestamp?: string;
  like_count?: number;
  comments_count?: number;
};

export function igFormat(m: Pick<IgMedia, "media_type" | "media_product_type">): "post" | "carousel" | "reel" | "story" {
  if (m.media_product_type === "STORY") return "story";
  if (m.media_product_type === "REELS") return "reel";
  if (m.media_type === "CAROUSEL_ALBUM") return "carousel";
  // Feed videos became reels on Instagram in 2022.
  if (m.media_type === "VIDEO") return "reel";
  return "post";
}

/** Instagram writes offsets as +0000, which not every parser accepts. */
export function parseIgTime(s: unknown): Date | null {
  if (typeof s !== "string") return null;
  const t = Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isFinite(t) ? new Date(t) : null;
}

export type InsightRow = { name?: string; values?: { value?: unknown; end_time?: string }[]; total_value?: { value?: unknown } };

/** `{ metric: value }` from an insights response, whichever of the two value shapes it uses. */
export function metricValues(data: InsightRow[] | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of data ?? []) {
    if (!r.name) continue;
    const v = num(r.total_value?.value ?? r.values?.[0]?.value);
    if (v !== null) out[r.name] = v;
  }
  return out;
}

/**
 * One post's results. Instagram retired "impressions" in 2025; "views" (times the post was shown or
 * played) replaces it, so views fill the impressions column. Without insights, the like and comment
 * counts on the media itself are used.
 */
export function postStats(m: IgMedia, insights: Record<string, number> | null) {
  const views = insights?.views ?? null;
  return {
    reach: insights?.reach ?? null,
    impressions: views,
    videoViews: igFormat(m) === "reel" ? views : null,
    likes: insights?.likes ?? num(m.like_count) ?? 0,
    comments: insights?.comments ?? num(m.comments_count) ?? 0,
    shares: insights?.shares ?? null,
    saves: insights?.saved ?? null,
  };
}

// ------------------------------------------------------------------ Pacific-time days

/** Instagram's daily insights run midnight to midnight Pacific time. */
const PT = "America/Los_Angeles";
const dateFmt = new Intl.DateTimeFormat("en-CA", { timeZone: PT, year: "numeric", month: "2-digit", day: "2-digit" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: PT, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** The Pacific-time calendar date (YYYY-MM-DD) of an instant. */
export function ptDateKey(t: Date): string {
  return dateFmt.format(t);
}

export function addDaysKey(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The instant a Pacific-time calendar date begins (UTC-8 in winter, UTC-7 in summer). */
export function ptMidnight(key: string): Date {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  for (const offset of [8, 7]) {
    const t = new Date(Date.UTC(y, m - 1, d, offset));
    if (timeFmt.format(t) === "00:00" && ptDateKey(t) === key) return t;
  }
  return new Date(Date.UTC(y, m - 1, d, 8));
}

export const unixSeconds = (t: Date) => Math.floor(t.getTime() / 1000);

/** The last `n` complete Pacific-time days, oldest first (today is still in progress, so it's left out). */
export function lastPtDays(n: number, now = new Date()): string[] {
  const today = ptDateKey(now);
  return Array.from({ length: n }, (_, i) => addDaysKey(today, i - n));
}

/** A daily time series as `{ day: value }`. Each value's end_time is the midnight that ends its day. */
export function seriesByDay(data: InsightRow[] | undefined, metric: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of data?.find((r) => r.name === metric)?.values ?? []) {
    const end = parseIgTime(v.end_time);
    const n = num(v.value);
    if (end && n !== null) out[ptDateKey(new Date(end.getTime() - 1000))] = n;
  }
  return out;
}

// ------------------------------------------------------------------ errors

export type IgErrorKind = "auth" | "permission" | "rate_limit" | "server" | "client";

/** Graph API errors carry a numeric code; the HTTP status alone isn't reliable. */
export function classifyGraphError(status: number, code?: number | null): IgErrorKind {
  if (code === 190 || code === 102 || status === 401) return "auth";
  if (code === 4 || code === 17 || code === 32 || code === 613 || code === 80002 || status === 429) return "rate_limit";
  if (code === 10 || (typeof code === "number" && code >= 200 && code < 300) || status === 403) return "permission";
  if (code === 1 || code === 2 || status >= 500) return "server";
  return "client";
}

/** How long Meta says to wait after a rate limit (estimated_time_to_regain_access, in minutes). */
export function regainAccessMs(headers: Headers): number | null {
  let minutes = 0;
  for (const h of ["x-business-use-case-usage", "x-app-usage"]) {
    for (const m of (headers.get(h) ?? "").matchAll(/"estimated_time_to_regain_access"\s*:\s*(\d+)/g)) minutes = Math.max(minutes, Number(m[1]));
  }
  return minutes > 0 ? minutes * 60_000 : null;
}
