/**
 * X (Twitter) API v2 helpers that don't touch the network or the database (pure, safe for client and
 * server): post length as X counts it, the media rules for a post, error classification and the
 * rate-limit wait. Limits follow docs.x.com; review them against the current docs before launch.
 */

export const X_LIMITS = {
  /** Weighted characters per post (see xTextLength). */
  text: 280,
  /** Photos per post. */
  photos: 4,
  /** The simple (one-request) media upload takes images up to 5 MB. */
  imageBytes: 5 * 1024 * 1024,
  /** Longest side we send; X accepts up to 8192, smaller keeps converted photos under 5 MB. */
  imageMaxSide: 4096,
  altText: 1000,
} as const;

/** Image types X accepts as they are. Anything else is converted to JPEG before upload. */
export const X_IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;

/** Posting needs tweet.write; photos also need media.write. */
export const X_POST_SCOPE = "tweet.write";
export const X_MEDIA_SCOPE = "media.write";

/** Links of any length count as 23 characters on X. Bare domains with a common ending count too. */
const URL_RE = /\bhttps?:\/\/[^\s]+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|in|io|co|app|dev|ai|me|xyz|info|biz|shop|store|online|site|uk|us)\b(?:\/[^\s]*)?/gi;
const URL_WEIGHT = 23;
/** Code point ranges X counts as one character; everything else (CJK, most symbols) counts as two. */
const LIGHT_RANGES: [number, number][] = [[0, 4351], [8192, 8205], [8208, 8223], [8242, 8247]];
const EMOJI_RE = /\p{Extended_Pictographic}/u;

const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;

/**
 * A post's length as X counts it (twitter-text's weighted length): Latin text 1 per character, CJK and
 * other wide scripts 2, an emoji 2 however many code points it's made of, and any link 23.
 */
export function xTextLength(text: string): number {
  let total = 0;
  const rest = text.normalize("NFC").replace(URL_RE, () => {
    total += URL_WEIGHT;
    return "";
  });
  const graphemes = segmenter ? Array.from(segmenter.segment(rest), (s) => s.segment) : Array.from(rest);
  for (const g of graphemes) {
    if (EMOJI_RE.test(g)) {
      total += 2;
      continue;
    }
    for (const ch of g) {
      const cp = ch.codePointAt(0)!;
      total += LIGHT_RANGES.some(([lo, hi]) => cp >= lo && cp <= hi) ? 1 : 2;
    }
  }
  return total;
}

export type XMediaFacts = { fileName?: string; mimeType: string };

/** What X can't take in one post. Errors when the post is published directly, warnings for a reminder. */
export function xMediaIssues(media: XMediaFacts[], direct: boolean): { level: "error" | "warning"; message: string }[] {
  const level = direct ? "error" : "warning";
  const out: { level: "error" | "warning"; message: string }[] = [];
  const photos = media.filter((m) => m.mimeType.startsWith("image/"));
  const videos = media.filter((m) => m.mimeType.startsWith("video/"));
  if (photos.length > X_LIMITS.photos) out.push({ level, message: `X allows up to ${X_LIMITS.photos} photos in a post; this one has ${photos.length}.` });
  if (photos.length && videos.length) out.push({ level, message: "X doesn't allow photos and a video in the same post." });
  return out;
}

export type XErrorKind = "auth" | "permission" | "rate_limit" | "server" | "client";

export function classifyXStatus(status: number): XErrorKind {
  if (status === 401) return "auth";
  if (status === 402 || status === 403) return "permission";
  if (status === 429) return "rate_limit";
  if (status >= 500) return "server";
  return "client";
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** X's reason from an error body: v2 problem details ({ title, detail }), or the older { errors: [{ message }] }. */
export function xErrorDetail(body: unknown): string | null {
  if (!isObj(body)) return null;
  const first = Array.isArray(body.errors) && isObj(body.errors[0]) ? body.errors[0] : null;
  return str(body.detail) ?? str(body.reason) ?? str(first?.message) ?? str(first?.detail) ?? str(body.title) ?? str(body.error_description) ?? null;
}

/** X's daily per-user post limit can last up to a day; a wait longer than that is a bad header. */
const MAX_WAIT_MS = 24 * 3600_000;

/**
 * How long X asked us to wait after a 429, in ms: until the daily per-user limit resets when that's the
 * one used up, else until the 15-minute window resets (x-rate-limit-reset, epoch seconds), else Retry-After.
 */
export function xRetryAfterMs(headers: Headers, now = Date.now()): number | null {
  const at = (name: string) => {
    const v = headers.get(name);
    return v && /^\d+$/.test(v.trim()) ? Number(v.trim()) * 1000 : null;
  };
  const daily = headers.get("x-user-limit-24hour-remaining")?.trim() === "0" ? at("x-user-limit-24hour-reset") : null;
  const reset = daily ?? at("x-rate-limit-reset");
  if (reset !== null) return Math.min(Math.max(0, reset - now), MAX_WAIT_MS);
  const retry = headers.get("retry-after")?.trim();
  if (retry && /^\d+$/.test(retry)) return Math.min(Number(retry) * 1000, MAX_WAIT_MS);
  return null;
}

export type XUser = { id: string; username: string; name: string; imageUrl: string | null };

/** GET /2/users/me → the signed-in account. X's default avatar URL is the 48px "_normal" size; ask for 200px. */
export function parseXUser(json: unknown): XUser | null {
  const d = isObj(json) && isObj(json.data) ? json.data : null;
  const id = d && (typeof d.id === "string" || typeof d.id === "number") ? String(d.id) : null;
  if (!d || !id) return null;
  const username = str(d.username) ?? id;
  const image = str(d.profile_image_url);
  return { id, username, name: str(d.name) ?? username, imageUrl: image ? image.replace(/_normal(\.\w+)$/, "_200x200$1") : null };
}

/** The body of POST /2/tweets. */
export function buildTweetBody(text: string, mediaIds: string[]): { text: string; media?: { media_ids: string[] } } {
  return mediaIds.length ? { text, media: { media_ids: mediaIds } } : { text };
}

export const tweetUrl = (username: string | null | undefined, id: string) =>
  username && /^\w{1,15}$/.test(username) ? `https://x.com/${username}/status/${id}` : `https://x.com/i/web/status/${id}`;
