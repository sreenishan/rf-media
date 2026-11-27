/**
 * Pure Instagram helpers (no I/O) for the Instagram API with Unified login (graph.facebook.com):
 * token and profile parsing, insights mapping, the Pacific-time days Instagram reports in, and the
 * publishing rules and error meanings. Safe to import in the browser (the studio's checks use it).
 * Docs: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login
 * Unit-tested in tests/instagram.test.ts.
 */

/** Needed for reach, views and other insights. Without it only posts and like/comment counts import. */
export const IG_INSIGHTS_SCOPE = "instagram_manage_insights";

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

/**
 * The code exchange's token. With Unified login it's a business integration system user token, which
 * by default never expires (no expires_in); a configuration can make it last 60 days instead.
 */
export function parseCodeExchange(json: unknown, now = Date.now()): { accessToken: string; expiresAt: Date | undefined } {
  const row = unwrap(json);
  if (!row || typeof row.access_token !== "string" || !row.access_token) throw new Error("Meta didn't return an access token.");
  const secs = num(row.expires_in);
  return { accessToken: row.access_token, expiresAt: secs ? new Date(now + secs * 1000) : undefined };
}

/**
 * debug_token: the permissions granted, when the token expires (0 means never), and the Instagram
 * accounts the Instagram permissions were granted for (granular_scopes target_ids).
 */
export function parseTokenInfo(json: unknown): { scopes: string[]; expiresAt: Date | undefined; instagramIds: string[] } {
  const data = isObj(json) && isObj(json.data) ? json.data : {};
  const scopes = Array.isArray(data.scopes) ? data.scopes.filter((s): s is string => typeof s === "string") : [];
  const exp = num(data.expires_at);
  const ids = new Set<string>();
  for (const g of Array.isArray(data.granular_scopes) ? data.granular_scopes : []) {
    if (!isObj(g) || typeof g.scope !== "string" || !g.scope.startsWith("instagram_") || !Array.isArray(g.target_ids)) continue;
    for (const t of g.target_ids) if (typeof t === "string" || typeof t === "number") ids.add(String(t));
  }
  return { scopes, expiresAt: exp ? new Date(exp * 1000) : undefined, instagramIds: [...ids] };
}

/**
 * debug_token, when renewing: whether Meta still accepts the token (only an explicit is_valid: false
 * counts as no), what kind it is ("USER", "PAGE", "SYSTEM_USER"…), and when it expires (undefined:
 * never; Meta writes expires_at 0). Throws when the reply doesn't describe a token.
 */
export function parseTokenStatus(json: unknown): { valid: boolean; type: string | null; expiresAt: Date | undefined } {
  const data = isObj(json) && isObj(json.data) ? json.data : null;
  if (!data) throw new Error("Meta didn't describe the token.");
  const exp = num(data.expires_at);
  return { valid: data.is_valid !== false, type: typeof data.type === "string" ? data.type.toUpperCase() : null, expiresAt: exp ? new Date(exp * 1000) : undefined };
}

/**
 * What renewing a Meta connection's token came to (lib/integrations/tokens.ts renewAccess):
 * - renewed: store this token. expiresAt undefined: it never expires.
 * - kept: Meta offers nothing better for this token. It stays, with the usual warning before it lapses;
 *   `reason` says why, for the server log.
 * - rejected: Meta no longer accepts the token, so only reconnecting helps.
 * - failed: something went wrong on the way (Meta unavailable, a rate limit). The next sync tries again.
 * Messages are for people and the server log: they never contain a token.
 */
export type MetaRenewal =
  | { kind: "renewed"; accessToken: string; expiresAt: Date | undefined }
  | { kind: "kept"; reason: string }
  | { kind: "rejected"; message: string }
  | { kind: "failed"; message: string };

/** The Instagram accounts the person shared when connecting (one token covers them all). */
export function parseAssignedAccounts(json: unknown): { id: string; username: string | null }[] {
  const rows = isObj(json) && Array.isArray(json.data) ? json.data : [];
  return rows
    .filter(isObj)
    .map((r) => ({ id: typeof r.id === "string" || typeof r.id === "number" ? String(r.id) : "", username: typeof r.username === "string" ? r.username : null }))
    .filter((r) => r.id);
}

export type IgProfile = { userId: string; username: string; name: string | null; accountType: string; pictureUrl: string | null; followers: number | null };

/** The professional account's profile (`id` on graph.facebook.com; `user_id` in older Instagram Login replies). */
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

/** Instagram shares an account's daily insights once it has this many followers. */
const INSIGHTS_MIN_FOLLOWERS = 100;

/**
 * Whether Instagram refused daily insights because the account is too small: it has fewer than 100
 * followers, or Meta's message says there aren't enough followers or viewers (the wording varies).
 * Any other refusal (a missing permission, a changed metric) is a real problem to report.
 */
export function tooFewFollowersForInsights(followers: number | null, message: string): boolean {
  if (followers !== null && followers < INSIGHTS_MIN_FOLLOWERS) return true;
  return /\b(?:not enough|too few|insufficient|fewer than|less than|at least|minimum of)\b[^.]{0,30}?\b(?:followers|viewers)\b/i.test(message);
}

// ------------------------------------------------------------------ publishing

/** Needed to publish. Without it, the account's posts go through the reminder workflow. */
export const IG_PUBLISH_SCOPE = "instagram_content_publish";

/**
 * Instagram's publishing rules (content publishing docs, v27.0). Photos that aren't JPEG or are over
 * 8 MB are converted before upload, so neither is a check here.
 */
export const IG_LIMITS = {
  hashtags: 30,
  mentions: 20,
  carouselItems: 20,
  /** Feed photos run from 4:5 (portrait) to 1.91:1 (landscape). */
  minRatio: 4 / 5,
  maxRatio: 1.91,
  imageBytes: 8 * 1024 * 1024,
  /** Instagram scales wider photos down to this width anyway. */
  imageMaxWidth: 1440,
  reelMinSeconds: 3,
  reelMaxSeconds: 15 * 60,
  videoBytes: 300 * 1024 * 1024,
} as const;

/** Hashtags and @mentions as Instagram counts them (a # or @ inside a word, URL or email doesn't count). */
export const countHashtags = (text: string) => text.match(/(?:^|[^\p{L}\p{N}_&/])#[\p{L}\p{N}_]+/gu)?.length ?? 0;
export const countMentions = (text: string) => text.match(/(?:^|[^\p{L}\p{N}_./])@[\p{L}\p{N}_][\p{L}\p{N}_.]*/gu)?.length ?? 0;

export type IgMediaFacts = { fileName?: string; mimeType: string; sizeBytes?: number | null; width?: number | null; height?: number | null; durationSeconds?: number | null };
export type IgPostType = "image" | "reel" | "carousel";

/**
 * Which kind of Instagram post a draft becomes: one photo is a photo post, one video a reel, and
 * two or more files a carousel. A reel must be a single video.
 */
export function igPostType(format: string, media: Pick<IgMediaFacts, "mimeType">[]): { type: IgPostType } | { error: string } {
  const isVideo = (m: Pick<IgMediaFacts, "mimeType">) => m.mimeType.startsWith("video/");
  if (!media.length) return { error: "Instagram posts need a photo or video." };
  if (format === "reel") {
    if (media.length > 1) return { error: "A reel is a single video. Remove the other files, or change the format to a carousel." };
    return isVideo(media[0]!) ? { type: "reel" } : { error: "Reels need a video. Choose a video, or change the format to a single post." };
  }
  if (media.length === 1) return { type: isVideo(media[0]!) ? "reel" : "image" };
  if (media.length > IG_LIMITS.carouselItems) return { error: `Instagram carousels can have up to ${IG_LIMITS.carouselItems} photos or videos; this one has ${media.length}.` };
  return { type: "carousel" };
}

const ratioText = (r: number) => (r >= 1 ? `${(Math.round(r * 100) / 100).toString()}:1` : `1:${(Math.round((1 / r) * 100) / 100).toString()}`);

/**
 * Media rules for posts RF Media publishes to Instagram. When the post goes through the reminder
 * workflow, the Instagram app crops and trims on its own, so the same findings are only warnings.
 */
export function instagramMediaIssues(format: string, media: IgMediaFacts[], direct: boolean): { level: "error" | "warning"; message: string }[] {
  const out: { level: "error" | "warning"; message: string }[] = [];
  // Stories are posted by hand from a reminder, in the Instagram app, which fits them to 9:16.
  if (!media.length || format === "story") return out;
  const level = direct ? "error" : "warning";
  const plan = igPostType(format, media);
  if ("error" in plan) return [{ level, message: plan.error }];
  media.forEach((m, i) => {
    const name = m.fileName ? `“${m.fileName}”` : media.length > 1 ? `Item ${i + 1}` : m.mimeType.startsWith("video/") ? "The video" : "The photo";
    if (m.mimeType.startsWith("image/")) {
      if (m.mimeType === "image/gif") out.push({ level: "warning", message: `${name} is a GIF: Instagram shows it as a still photo (its first frame).` });
      if (m.width && m.height) {
        const r = m.width / m.height;
        // 1% tolerance: Instagram itself rounds, and phone crops are rarely exact.
        if (r < IG_LIMITS.minRatio * 0.99) out.push({ level, message: `${name} is too tall for an Instagram feed post (${ratioText(r)}). Instagram accepts 4:5 portrait up to 1.91:1 landscape: crop it to 4:5 or square.` });
        else if (r > IG_LIMITS.maxRatio * 1.01) out.push({ level, message: `${name} is too wide for an Instagram feed post (${ratioText(r)}). Instagram accepts 4:5 portrait up to 1.91:1 landscape: crop it to 1.91:1 or square.` });
      }
      return;
    }
    if ((m.sizeBytes ?? 0) > IG_LIMITS.videoBytes) out.push({ level, message: `${name} is larger than Instagram's 300 MB limit for videos.` });
    const secs = m.durationSeconds;
    if (secs && secs < IG_LIMITS.reelMinSeconds) out.push({ level, message: `${name} is shorter than 3 seconds, Instagram's minimum for videos.` });
    else if (secs && plan.type === "reel" && secs > IG_LIMITS.reelMaxSeconds) out.push({ level, message: `${name} is longer than 15 minutes, Instagram's limit for reels.` });
  });
  return out;
}

/** What to do about a content-publishing error, by Meta's error_subcode. */
export type IgPublishProblem = {
  message: string;
  /** later: same upload, after waitMs. fresh: start a new upload. ready: still processing, check again. no: needs a change. */
  retry: "later" | "fresh" | "ready" | "no";
  waitMs?: number;
};

const PUBLISH_PROBLEMS: Record<number, IgPublishProblem> = {
  2207042: { message: "Instagram's daily limit for posts published by apps was reached (about 50 in 24 hours).", retry: "later", waitMs: 60 * 60_000 },
  2207027: { message: "Instagram is still processing the media.", retry: "ready" },
  2207020: { message: "Instagram's copy of the upload expired.", retry: "fresh" },
  2207008: { message: "Instagram couldn't find the upload.", retry: "fresh" },
  2207006: { message: "Instagram couldn't find the upload.", retry: "fresh" },
  2207001: { message: "Instagram had a server error.", retry: "fresh" },
  2207032: { message: "Instagram couldn't create the post.", retry: "fresh" },
  2207053: { message: "Instagram had an unknown upload error.", retry: "fresh" },
  2207003: { message: "Instagram took too long to download the file.", retry: "fresh" },
  2207052: { message: "Instagram couldn't download the file from RF Media's storage.", retry: "fresh" },
  2207005: { message: "Instagram didn't accept the photo's file format. Upload it as a JPEG.", retry: "no" },
  2207009: { message: "Instagram only accepts feed photos from 4:5 portrait to 1.91:1 landscape. Crop the photo, then try again.", retry: "no" },
  2207004: { message: "The photo is larger than Instagram's 8 MB limit.", retry: "no" },
  2207010: { message: "The caption is too long for Instagram: 2,200 characters, 30 hashtags and 20 @mentions at most.", retry: "no" },
  2207040: { message: "Instagram allows at most 20 @mentions in a post.", retry: "no" },
  2207026: { message: "Instagram couldn't use this video. Videos must be MP4 or MOV, with H.264 or HEVC video and AAC audio, 3 seconds to 15 minutes long.", retry: "no" },
  2207057: { message: "The video's cover time is outside the video.", retry: "no" },
  2207028: { message: "Instagram carousels need 2 to 20 photos or videos.", retry: "no" },
  2207023: { message: "Instagram didn't recognise the media type.", retry: "no" },
  2207051: { message: "Instagram blocked this post as possible spam. If that's a mistake, report it in the Instagram app, then try again.", retry: "no" },
  2207050: { message: "Instagram has restricted this account. Open the Instagram app to resolve it, then try again.", retry: "no" },
};

export function publishProblem(subcode: number | null | undefined): IgPublishProblem | null {
  return subcode ? (PUBLISH_PROBLEMS[subcode] ?? null) : null;
}

/** A failed container's `status` holds the error subcode, e.g. "ERROR: 2207026" (shape varies, so any 7-digit run counts). */
export function statusSubcode(status: unknown): number | null {
  const m = typeof status === "string" ? status.match(/\b(\d{7})\b/) : null;
  return m ? Number(m[1]) : null;
}

export type IgContainerStatus = "EXPIRED" | "ERROR" | "FINISHED" | "IN_PROGRESS" | "PUBLISHED";

export function parseContainerStatus(json: unknown): { code: IgContainerStatus | null; subcode: number | null } {
  const o = isObj(json) ? json : {};
  const code = typeof o.status_code === "string" && ["EXPIRED", "ERROR", "FINISHED", "IN_PROGRESS", "PUBLISHED"].includes(o.status_code) ? (o.status_code as IgContainerStatus) : null;
  return { code, subcode: statusSubcode(o.status) };
}

/**
 * Publishing progress saved on the post (platformPayload.instagram) between steps, so a retry
 * reuses Instagram's upload instead of creating a second post.
 */
export type IgPublishState = {
  contentId: string;
  /** Changes when the caption, media or format changes; a stale upload is then discarded. */
  fingerprint: string;
  /** Carousel items, once created. */
  children?: string[];
  /** The upload to publish (the carousel itself for carousels). */
  containerId?: string;
  /** When the first upload for this attempt was created. */
  startedAt: string;
  /** Set just before asking Instagram to publish. */
  publishRequestedAt?: string;
  /**
   * Instagram answered the publish request with an error meaning "make a new upload". Such an error can
   * still come for a post that went live, so the next attempt checks the upload before replacing it.
   */
  discard?: boolean;
};

export function parsePublishState(json: unknown, contentId: string): IgPublishState | null {
  if (!isObj(json) || json.contentId !== contentId || typeof json.fingerprint !== "string" || typeof json.startedAt !== "string") return null;
  const ids = (v: unknown) => (Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : undefined);
  return {
    contentId,
    fingerprint: json.fingerprint,
    startedAt: json.startedAt,
    children: ids(json.children),
    containerId: typeof json.containerId === "string" ? json.containerId : undefined,
    publishRequestedAt: typeof json.publishRequestedAt === "string" ? json.publishRequestedAt : undefined,
    discard: json.discard === true ? true : undefined,
  };
}
