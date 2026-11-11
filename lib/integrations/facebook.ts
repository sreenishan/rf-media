import "server-only";
import type { SocialAccount } from "@prisma/client";
import { env } from "@/lib/env";
import { sha256 } from "@/lib/crypto";
import { getObject, putObjectAt, temporaryPublicUrl, variantPath } from "@/lib/media";
import { classifyGraphError, parseCodeExchange, parseTokenInfo, regainAccessMs, type IgErrorKind } from "@/lib/integrations/instagram-parse";
import {
  FB_LIMITS, fbPostType, parsePages, parsePageToken, parseRecent, safePostUrl, sameText,
  type FbPostType, type FbPublishState,
} from "@/lib/integrations/facebook-parse";

/**
 * Facebook Pages: sign-in (Facebook Login, or Facebook Login for Business with a configuration),
 * the Pages the person manages, and publishing to them. Calls go to graph.facebook.com with the
 * same Graph API version as Instagram (INSTAGRAM_API_VERSION).
 *
 * The person's long-lived token (about 60 days) is what's stored, like LinkedIn's: the usual
 * "reconnect soon" warning covers its expiry. Each publish asks for the Page's own token with it,
 * so disconnecting and revoking work the same way as for Instagram.
 * https://developers.facebook.com/docs/pages-api/posts
 */
const GRAPH = "https://graph.facebook.com";

export class FacebookError extends Error {
  constructor(
    message: string,
    public kind: IgErrorKind,
    public status: number,
    public code: number | null = null,
    public retryAfterMs: number | null = null,
  ) {
    super(message);
  }
  get retryable() {
    return this.kind === "rate_limit" || this.kind === "server";
  }
}

type GraphError = { message?: string; code?: number; error_subcode?: number; is_transient?: boolean };

/**
 * One call to graph.facebook.com. GET sends the token in the query string; POST sends it with the
 * other parameters in a form body (captions and media links can be long). URLs are never logged.
 */
async function fbRequest<T>(
  token: string,
  path: string,
  params: Record<string, string | number> = {},
  opts: { method?: "GET" | "POST"; timeoutMs?: number; noToken?: boolean } = {},
): Promise<T> {
  const method = opts.method ?? "GET";
  const url = new URL(`${GRAPH}/${env.INSTAGRAM_API_VERSION}${path}`);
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
    throw new FacebookError("Couldn't reach Facebook. We'll retry.", "server", 0);
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {}
  const e = (json as { error?: GraphError } | null)?.error;
  if (!res.ok || e) {
    let kind = classifyGraphError(res.status, e?.code);
    if (kind === "client" && e?.is_transient) kind = "server";
    const detail = e?.message ? `: ${e.message.slice(0, 200)}` : "";
    const msg =
      kind === "auth" ? "Facebook rejected the access token. Reconnect the Page."
      : kind === "permission" ? `Facebook denied access (a permission or Page role is missing)${detail}`
      : kind === "rate_limit" ? "Facebook rate limit reached. We'll retry later."
      : kind === "server" ? `Facebook is temporarily unavailable (${res.status}).`
      : `Facebook rejected the request (${res.status})${detail}`;
    throw new FacebookError(msg, kind, res.status, e?.code ?? null, kind === "rate_limit" ? regainAccessMs(res.headers) : null);
  }
  return json as T;
}

// ------------------------------------------------------------------ sign-in and Pages

/**
 * Exchanges the login code for the person's token, then for a long-lived one (about 60 days): Page
 * tokens derived from it don't expire while it's valid. The permissions granted come from debug_token;
 * if that check fails, the requested ones are assumed.
 */
export async function exchangeFacebookCode(input: { code: string; redirectUri: string; clientId: string; clientSecret: string; fallbackScopes: string[] }) {
  const app = { client_id: input.clientId, client_secret: input.clientSecret };
  const short = parseCodeExchange(await fbRequest<unknown>("", "/oauth/access_token", { ...app, redirect_uri: input.redirectUri, code: input.code }, { noToken: true }));
  // A long-lived token is what keeps scheduled posts publishing; without one, fall back to the short one.
  const long = await fbRequest<unknown>("", "/oauth/access_token", { ...app, grant_type: "fb_exchange_token", fb_exchange_token: short.accessToken }, { noToken: true })
    .then((j) => parseCodeExchange(j))
    .catch(() => null);
  const token = long ?? short;
  const info = await fbRequest<unknown>(`${input.clientId}|${input.clientSecret}`, "/debug_token", { input_token: token.accessToken })
    .then(parseTokenInfo)
    .catch(() => null);
  return {
    accessToken: token.accessToken,
    expiresAt: token.expiresAt ?? info?.expiresAt,
    scopes: info?.scopes.length ? info.scopes : input.fallbackScopes,
  };
}

/** The Pages the person manages and shared at sign-in. */
export async function fetchFacebookPages(token: string) {
  const pages = parsePages(await fbRequest<unknown>(token, "/me/accounts", { fields: "id,name,picture{url},tasks", limit: 100 }));
  return pages.map((p) => ({ platformAccountId: p.id, username: p.name, displayName: p.name, accountType: "page", imageUrl: p.pictureUrl }));
}

/** The Page's own token, which every Page call needs. Fails when the person no longer manages the Page. */
async function pageToken(userToken: string, pageId: string): Promise<string> {
  const t = parsePageToken(await fbRequest<unknown>(userToken, `/${pageId}`, { fields: "access_token" }));
  if (!t) {
    throw new FacebookError(
      "Facebook didn't give access to this Page. Check you still manage it and that it was selected when connecting, then reconnect.",
      "permission",
      403,
    );
  }
  return t;
}

// ------------------------------------------------------------------ publishing

export type FbPublishMedia = { id: string; storagePath: string; mimeType: string; sizeBytes: number; fileName: string };

export type FbPublishInput = {
  account: Pick<SocialAccount, "id" | "platformAccountId">;
  /** The person's token (stored on the account). */
  token: string;
  contentId: string;
  format: string;
  text: string;
  altText?: string;
  media: FbPublishMedia[];
  state: FbPublishState | null;
  saveState: (state: FbPublishState | null) => Promise<void>;
};

export type FbPublishResult = { postId: string; url: string | null; recovered: boolean };

/** Facebook downloads photos straight away and videos within minutes; links last longer to be safe. */
const LINK_TTL_SECONDS = 2 * 3600;

function fingerprint(input: FbPublishInput) {
  return sha256(JSON.stringify([input.account.id, input.format, input.text, input.altText ?? "", input.media.map((m) => [m.id, m.storagePath, m.sizeBytes])])).slice(0, 32);
}

/** A photo Facebook accepts: JPEG, PNG, GIF, BMP or TIFF, at most 10 MB. Others become a JPEG kept next to the original. */
async function facebookPhotoPath(m: FbPublishMedia): Promise<string> {
  if (FB_LIMITS.imageTypes.includes(m.mimeType) && m.sizeBytes <= FB_LIMITS.imageBytes) return m.storagePath;
  const fail = () => new FacebookError(`Couldn't convert “${m.fileName}” to a JPEG for Facebook. Upload it as a JPEG or PNG under 10 MB instead.`, "client", 0);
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
      out = await sharp(input, { animated: false })
        .rotate()
        .resize({ width: FB_LIMITS.imageMaxWidth, withoutEnlargement: true })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      if (out.length <= FB_LIMITS.imageBytes) break;
    }
  } catch {
    throw fail();
  }
  if (!out || out.length > FB_LIMITS.imageBytes) throw fail();
  return putObjectAt(variantPath(m.storagePath, "fb", "jpg"), out, "image/jpeg");
}

const photoUrl = async (m: FbPublishMedia) => temporaryPublicUrl(await facebookPhotoPath(m), LINK_TTL_SECONDS);
const altText = (input: FbPublishInput): Record<string, string> => (input.altText?.trim() ? { alt_text_custom: input.altText.trim().slice(0, 1000) } : {});

/** Creates the post on the Page. Returns the Page post ID (or the video ID for a video). */
async function createPost(input: FbPublishInput, page: string, type: FbPostType): Promise<string> {
  const pageId = input.account.platformAccountId;
  const post = (path: string, params: Record<string, string>, timeoutMs = 45_000) => fbRequest<{ id?: string; post_id?: string }>(page, `/${pageId}${path}`, params, { method: "POST", timeoutMs });

  if (type === "text") {
    const res = await post("/feed", { message: input.text });
    if (res.id) return res.id;
  } else if (type === "photo") {
    const res = await post("/photos", { url: await photoUrl(input.media[0]!), caption: input.text, ...altText(input) });
    // post_id is the Page post; id is the photo itself.
    if (res.post_id ?? res.id) return (res.post_id ?? res.id)!;
  } else if (type === "album") {
    // Photos are uploaded without being posted, then attached to one post, in the order chosen.
    const ids: string[] = [];
    for (const [i, m] of input.media.entries()) {
      const res = await post("/photos", { url: await photoUrl(m), published: "false", ...(i === 0 ? altText(input) : {}) });
      if (!res.id) throw new FacebookError("Facebook didn't return a photo ID.", "server", 502);
      ids.push(res.id);
    }
    const attached = Object.fromEntries(ids.map((id, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: id })]));
    const res = await post("/feed", { message: input.text, ...attached });
    if (res.id) return res.id;
  } else {
    // Facebook downloads the video from the link and processes it; the post appears once that's done.
    const res = await post("/videos", { file_url: await temporaryPublicUrl(input.media[0]!.storagePath, LINK_TTL_SECONDS), description: input.text }, 90_000);
    if (res.id) return res.id;
  }
  throw new FacebookError("Facebook didn't confirm the post ID. RF Media will check before trying again.", "server", 502);
}

/**
 * An earlier attempt may have posted although its reply never arrived (a timeout, or a crash). Looks
 * for it among the Page's latest posts (or videos) by its text, before posting again.
 */
async function findEarlierPost(input: FbPublishInput, page: string, state: FbPublishState): Promise<FbPublishResult | null> {
  const pageId = input.account.platformAccountId;
  const since = Date.parse(state.startedAt) - 5 * 60_000;
  const lists = [
    fbRequest<unknown>(page, `/${pageId}/published_posts`, { fields: "id,message,permalink_url,created_time", limit: 10 }).then((j) => parseRecent(j, "message")),
  ];
  if (state.type === "video") lists.push(fbRequest<unknown>(page, `/${pageId}/videos`, { fields: "id,description,permalink_url,created_time", limit: 10 }).then((j) => parseRecent(j, "description")));
  const recent = (await Promise.all(lists)).flat().filter((p) => p.createdAt >= since);
  const match = recent.find((p) => sameText(p.text, input.text));
  return match ? { postId: match.id, url: match.url ?? `https://www.facebook.com/${match.id}`, recovered: true } : null;
}

/** The post's public link, or Facebook's generic link to it when the permalink can't be read. */
async function permalink(page: string, postId: string): Promise<string> {
  const url = await fbRequest<{ permalink_url?: string }>(page, `/${postId}`, { fields: "permalink_url" })
    .then((r) => safePostUrl(r.permalink_url))
    .catch(() => null);
  return url ?? `https://www.facebook.com/${postId}`;
}

/**
 * Publishes one post to a Facebook Page: text, one photo, several photos in one post, or one video.
 * Safe to call again after a failure: a post that went live without a reply is found, not posted twice.
 */
export async function publishToFacebook(input: FbPublishInput): Promise<FbPublishResult> {
  const plan = fbPostType(input.format, input.media);
  if ("error" in plan) throw new FacebookError(plan.error, "client", 400);
  const page = await pageToken(input.token, input.account.platformAccountId);
  const print = fingerprint(input);

  // 1. An earlier attempt of this same post began: check whether it went live after all.
  if (input.state && input.state.fingerprint === print) {
    const earlier = await findEarlierPost(input, page, input.state);
    if (earlier) {
      await input.saveState(null);
      return earlier;
    }
  }

  // 2. Record the attempt before posting, so a lost reply can be recognised next time.
  await input.saveState({ contentId: input.contentId, fingerprint: print, startedAt: new Date().toISOString(), type: plan.type });
  let postId: string;
  try {
    postId = await createPost(input, page, plan.type);
  } catch (err) {
    // Facebook refused the post: nothing went live, so the next attempt needn't look for it.
    if (err instanceof FacebookError && err.status >= 400 && err.status < 500) await input.saveState(null);
    throw err;
  }
  await input.saveState(null);
  return { postId, url: await permalink(page, postId), recovered: false };
}
