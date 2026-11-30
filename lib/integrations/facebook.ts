import "server-only";
import type { SocialAccount } from "@prisma/client";
import { env } from "@/lib/env";
import { sha256 } from "@/lib/crypto";
import { mapLimit } from "@/lib/concurrency";
import { getObject, objectSize, putObjectAt, temporaryPublicUrl, variantPath } from "@/lib/media";
import {
  classifyGraphError, parseCodeExchange, parseTokenInfo, parseTokenStatus, regainAccessMs, type IgErrorKind, type MetaRenewal,
} from "@/lib/integrations/instagram-parse";
import { publishClock, type PublishClock } from "@/lib/integrations/publish-clock";
import {
  FB_LIMITS, fbPageCanPost, fbPostType, parsePages, parsePageToken, parseRecent, safePostUrl, sameText,
  type FbPostType, type FbPublishState,
} from "@/lib/integrations/facebook-parse";

/**
 * Facebook Pages: sign-in (Facebook Login, or Facebook Login for Business with a configuration),
 * the Pages the person manages, and publishing to them. Calls go to graph.facebook.com with the
 * same Graph API version as Instagram (INSTAGRAM_API_VERSION).
 *
 * Tokens: the person's long-lived token lasts about 60 days, and nothing renews it without them signing
 * in again. A Page's own token asked for with it never expires, so that's what an account keeps:
 * connecting stores the person's token, and the account's sync, queued as soon as it's connected,
 * swaps it for the Page's (lastingPageToken, from lib/integrations/tokens.ts). Publishing works with
 * either one: with the person's token, it asks for the Page's first.
 * https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived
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
    /** The request went out but no reply came back (a timeout or a dropped connection), so Facebook may have acted on it. */
    public noReply = false,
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
  } catch (err) {
    const timedOut = (err as { name?: string } | null)?.name === "TimeoutError";
    throw new FacebookError(timedOut ? "Facebook didn't reply in time." : "Couldn't reach Facebook. We'll retry.", "server", 0, null, null, true);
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
 * Exchanges the login code for the person's token, then for a long-lived one (about 60 days): a Page's
 * token asked for with that one never expires (lastingPageToken). The permissions granted come from
 * debug_token; if that check fails, the requested ones are assumed.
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

/**
 * The Pages the person manages and shared at sign-in. A Page they can't post to (no "Create content"
 * task) is marked cannotPublish, so connecting leaves it out instead of adding a Page whose every post
 * would fail.
 */
export async function fetchFacebookPages(token: string) {
  const pages = parsePages(await fbRequest<unknown>(token, "/me/accounts", { fields: "id,name,picture{url},tasks", limit: 100 }));
  return pages.map((p) => ({
    platformAccountId: p.id,
    username: p.name,
    displayName: p.name,
    accountType: "page",
    imageUrl: p.pictureUrl,
    ...(fbPageCanPost(p) ? {} : { cannotPublish: true as const }),
  }));
}

/** The Page's own token, which every Page call needs. Fails when the person no longer manages the Page. */
async function pageToken(userToken: string, pageId: string, timeoutMs: number): Promise<string> {
  const t = parsePageToken(await fbRequest<unknown>(userToken, `/${pageId}`, { fields: "access_token" }, { timeoutMs }));
  if (!t) {
    throw new FacebookError(
      "Facebook didn't give access to this Page. Check you still manage it and that it was selected when connecting, then reconnect.",
      "permission",
      403,
    );
  }
  return t;
}

/**
 * The token publishing uses: the one the account keeps when it's the Page's own (once its sync has
 * swapped the person's token for it), otherwise the Page's, asked for with the person's. /me says
 * whose token it is: the Page's, or the person's.
 */
async function publishingToken(stored: string, pageId: string, timeoutMs: () => number): Promise<string> {
  const me = await fbRequest<{ id?: unknown }>(stored, "/me", { fields: "id" }, { timeoutMs: timeoutMs() });
  if (String(me.id ?? "") === pageId) return stored;
  return pageToken(stored, pageId, timeoutMs());
}

// ------------------------------------------------------------------ keeping access

/** A person's token with less than a day left is a short-lived one (they last an hour or two). */
const SHORT_LIVED_MS = 86400_000;
/** Each call while renewing: renewing runs in the account's sync job, never in a publish. */
const RENEW_CALL_MS = 10_000;

const why = (err: unknown) => (err instanceof Error ? err.message : "unknown error");

/**
 * Swaps the person's token an account stores for its Page's own token, which never expires: Meta's
 * documented way to get one is to ask for it with a long-lived person's token. A short-lived one (the
 * long-lived swap failed when connecting) is swapped for a long-lived one first. debug_token confirms the
 * Page's token doesn't expire before it replaces the person's; if it would, the person's token stays.
 * https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived
 */
export async function lastingPageToken(
  input: { userToken: string; userTokenExpiresAt: Date | null; pageId: string; clientId: string; clientSecret: string },
  now = Date.now(),
): Promise<MetaRenewal> {
  const app = { client_id: input.clientId, client_secret: input.clientSecret };
  let person = input.userToken;
  if (input.userTokenExpiresAt && input.userTokenExpiresAt.getTime() - now < SHORT_LIVED_MS) {
    try {
      const swap = { ...app, grant_type: "fb_exchange_token", fb_exchange_token: person };
      person = parseCodeExchange(await fbRequest<unknown>("", "/oauth/access_token", swap, { noToken: true, timeoutMs: RENEW_CALL_MS })).accessToken;
    } catch (err) {
      return { kind: "failed", message: `Facebook didn't swap the short-lived token for a long-lived one: ${why(err)}` };
    }
  }
  let page: string;
  try {
    page = await pageToken(person, input.pageId, RENEW_CALL_MS);
  } catch (err) {
    // Only a refusal of the person's token itself ends the connection. A missing Page role can be given
    // back, and the publish error explains it meanwhile.
    if (err instanceof FacebookError && err.kind === "auth") return { kind: "rejected", message: "Facebook no longer accepts this connection. Reconnect the Page to keep publishing." };
    return { kind: "failed", message: why(err) };
  }
  let status: ReturnType<typeof parseTokenStatus>;
  try {
    status = parseTokenStatus(await fbRequest<unknown>(`${input.clientId}|${input.clientSecret}`, "/debug_token", { input_token: page }, { timeoutMs: RENEW_CALL_MS }));
  } catch (err) {
    return { kind: "failed", message: `Couldn't check the Page's token: ${why(err)}` };
  }
  if (!status.valid) return { kind: "kept", reason: "Meta says the Page's own token isn't valid, so the person's token stays" };
  if (status.expiresAt) return { kind: "kept", reason: `the Page's own token would expire too (${status.expiresAt.toISOString()}), so the person's token stays` };
  return { kind: "renewed", accessToken: page, expiresAt: undefined };
}

// ------------------------------------------------------------------ publishing

export type FbPublishMedia = { id: string; storagePath: string; mimeType: string; sizeBytes: number; fileName: string };

export type FbPublishInput = {
  account: Pick<SocialAccount, "id" | "platformAccountId">;
  /** The token stored on the account: the Page's own, or the person's until the account's sync swaps it. */
  token: string;
  contentId: string;
  format: string;
  text: string;
  altText?: string;
  media: FbPublishMedia[];
  state: FbPublishState | null;
  saveState: (state: FbPublishState | null) => Promise<void>;
  /**
   * Only find out whether an earlier attempt went live; never post anything now. For a post whose run
   * was held up for hours (the scheduler or the database was down): it mustn't go out late.
   */
  recoverOnly?: boolean;
};

export type FbPublishResult =
  | { kind: "published"; postId: string; url: string | null; recovered: boolean }
  /** A video upload that went unanswered isn't on the Page yet: look again after retryInMs, without uploading it again. */
  | { kind: "waiting"; since: Date; retryInMs: number }
  /** recoverOnly: no earlier attempt went live, and nothing was sent. */
  | { kind: "not_published" };
type FbPublished = Extract<FbPublishResult, { kind: "published" }>;

/**
 * Time limits for one publish, in milliseconds. The scheduler's job run is stopped after 60 seconds
 * (app/api/jobs/run), so a publish gets `publishMs` in all, and each Facebook call gets at most its
 * own limit within what's left. A slow step then ends as an ordinary error that's retried later, with
 * the saved attempt kept, instead of the run being stopped halfway through.
 */
export type FbTimeLimits = {
  publishMs: number;
  /** Reading: the Page's token, its latest posts, a post's link. */
  readMs: number;
  /** A text post, or the post that several photos are attached to. */
  postMs: number;
  /** Each photo: Facebook downloads it while the call waits. */
  photoMs: number;
  /** A video: Facebook downloads all of it while the call waits. */
  videoMs: number;
};

/** The limits every scheduled publish uses (tests pass shorter ones). */
export const FB_TIME_LIMITS: Readonly<FbTimeLimits> = Object.freeze({ publishMs: 45_000, readMs: 10_000, postMs: 20_000, photoMs: 20_000, videoMs: 40_000 });

/** Photos uploaded at the same time for a post with several photos. */
const PHOTO_UPLOADS_AT_ONCE = 4;

/**
 * A video upload Facebook didn't answer (no reply within videoMs, or a dropped connection) may still be
 * posted once Facebook has processed it, which takes minutes, and longer for a large file. Retries then
 * look for it every VIDEO_RECHECK_MS and never upload it again themselves. If it still isn't on the Page
 * VIDEO_WAIT_MS after it was sent, the attempt fails, for the person to check the Page before retrying:
 * uploading again then could post the video twice if Facebook is only slow, and the same file would
 * most likely go unanswered again.
 */
const VIDEO_RECHECK_MS = 5 * 60_000;
const VIDEO_WAIT_MS = 30 * 60_000;

/** Facebook downloads photos straight away and videos within minutes; links last longer to be safe. */
const LINK_TTL_SECONDS = 2 * 3600;

const outOfTime = () => new FacebookError("Facebook was slow to respond, so RF Media stopped this attempt.", "server", 0);

function fingerprint(input: FbPublishInput) {
  return sha256(JSON.stringify([input.account.id, input.format, input.text, input.altText ?? "", input.media.map((m) => [m.id, m.storagePath, m.sizeBytes])])).slice(0, 32);
}

/**
 * A photo Facebook accepts: JPEG, PNG, GIF, BMP or TIFF, at most 10 MB. Others become a JPEG kept next
 * to the original. The original never changes, so a copy made by an earlier attempt is used again.
 */
async function facebookPhotoPath(m: FbPublishMedia): Promise<string> {
  if (FB_LIMITS.imageTypes.includes(m.mimeType) && m.sizeBytes <= FB_LIMITS.imageBytes) return m.storagePath;
  const copy = variantPath(m.storagePath, "fb", "jpg");
  const made = await objectSize(copy).catch(() => null);
  if (made && made <= FB_LIMITS.imageBytes) return copy;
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
  return putObjectAt(copy, out, "image/jpeg");
}

const altText = (input: FbPublishInput): Record<string, string> => (input.altText?.trim() ? { alt_text_custom: input.altText.trim().slice(0, 1000) } : {});

/** Creates the post on the Page. Returns the Page post ID (or the video ID for a video). */
async function createPost(input: FbPublishInput, page: string, type: FbPostType, clock: PublishClock, limits: FbTimeLimits): Promise<string> {
  const pageId = input.account.platformAccountId;
  // Each call's time is worked out when it starts, from what's left of the publish.
  const post = async (path: string, params: Record<string, string>, limitMs: number) =>
    fbRequest<{ id?: string; post_id?: string }>(page, `/${pageId}${path}`, params, { method: "POST", timeoutMs: clock.timeoutFor(limitMs) });
  const photoUrl = (m: FbPublishMedia) => clock.within(facebookPhotoPath(m).then((path) => temporaryPublicUrl(path, LINK_TTL_SECONDS)));

  if (type === "text") {
    const res = await post("/feed", { message: input.text }, limits.postMs);
    if (res.id) return res.id;
  } else if (type === "photo") {
    const res = await post("/photos", { url: await photoUrl(input.media[0]!), caption: input.text, ...altText(input) }, limits.photoMs);
    // post_id is the Page post; id is the photo itself.
    if (res.post_id ?? res.id) return (res.post_id ?? res.id)!;
  } else if (type === "album") {
    // Photos are uploaded without being posted, a few at a time, then attached to one post in the
    // order chosen (whatever order the uploads finish in).
    const ids = await mapLimit(input.media, PHOTO_UPLOADS_AT_ONCE, async (m, i) => {
      const res = await post("/photos", { url: await photoUrl(m), published: "false", ...(i === 0 ? altText(input) : {}) }, limits.photoMs);
      if (!res.id) throw new FacebookError("Facebook didn't return a photo ID.", "server", 502);
      return res.id;
    });
    const attached = Object.fromEntries(ids.map((id, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: id })]));
    const res = await post("/feed", { message: input.text, ...attached }, limits.postMs);
    if (res.id) return res.id;
  } else {
    // Facebook downloads the video from the link while the call waits, then processes it; the post
    // appears once that's done. An upload that goes unanswered is handled by publishToFacebook.
    const fileUrl = await clock.within(temporaryPublicUrl(input.media[0]!.storagePath, LINK_TTL_SECONDS));
    const res = await post("/videos", { file_url: fileUrl, description: input.text }, limits.videoMs);
    if (res.id) return res.id;
  }
  throw new FacebookError("Facebook didn't confirm the post ID. RF Media will check before trying again.", "server", 502);
}

/**
 * An earlier attempt may have posted although its reply never arrived (a timeout, or a crash). Looks
 * for it among the Page's latest posts (or videos) by its text, before posting again.
 */
async function findEarlierPost(input: FbPublishInput, page: string, state: FbPublishState, clock: PublishClock, limits: FbTimeLimits): Promise<FbPublished | null> {
  const pageId = input.account.platformAccountId;
  const since = Date.parse(state.startedAt) - 5 * 60_000;
  const latest = async (edge: string, textField: "message" | "description") =>
    parseRecent(await fbRequest<unknown>(page, `/${pageId}/${edge}`, { fields: `id,${textField},permalink_url,created_time`, limit: 10 }, { timeoutMs: clock.timeoutFor(limits.readMs) }), textField);
  const lists = [latest("published_posts", "message")];
  if (state.type === "video") lists.push(latest("videos", "description"));
  const recent = (await Promise.all(lists)).flat().filter((p) => p.createdAt >= since);
  const match = recent.find((p) => sameText(p.text, input.text));
  return match ? { kind: "published", postId: match.id, url: match.url ?? `https://www.facebook.com/${match.id}`, recovered: true } : null;
}

/**
 * An earlier attempt's video upload went unanswered, and the video isn't on the Page (yet). Until
 * VIDEO_WAIT_MS after it was sent, the job runner is asked to look again later: nothing is uploaded and
 * the saved attempt stays as it is. After that, the attempt fails (see VIDEO_WAIT_MS). The attempt is
 * kept without the unanswered upload, so a retry looks for the video once more, then uploads it again.
 */
async function awaitUnansweredVideo(input: FbPublishInput, state: FbPublishState, unconfirmedAt: string): Promise<FbPublishResult> {
  const since = new Date(unconfirmedAt);
  if (Date.now() - since.getTime() < VIDEO_WAIT_MS) return { kind: "waiting", since, retryInMs: VIDEO_RECHECK_MS };
  await input.saveState({ contentId: state.contentId, fingerprint: state.fingerprint, startedAt: state.startedAt, type: state.type });
  throw new FacebookError(
    `Facebook didn't confirm the video upload, and the video still wasn't on the Page ${VIDEO_WAIT_MS / 60_000} minutes later. Facebook may still post it, so check the Page before you retry. A smaller or shorter video uploads faster.`,
    "client",
    0,
  );
}

/** The post's public link, or Facebook's generic link to it when the permalink can't be read (in time). */
async function permalink(page: string, postId: string, timeoutMs: () => number): Promise<string> {
  try {
    const r = await fbRequest<{ permalink_url?: string }>(page, `/${postId}`, { fields: "permalink_url" }, { timeoutMs: timeoutMs() });
    return safePostUrl(r.permalink_url) ?? `https://www.facebook.com/${postId}`;
  } catch {
    return `https://www.facebook.com/${postId}`;
  }
}

/**
 * Publishes one post to a Facebook Page: text, one photo, several photos in one post, or one video.
 * Safe to call again after a failure: it first looks for a post that went live although the reply was
 * lost. A video upload that went unanswered is never sent again by a retry: while the video isn't on the
 * Page, the result is "waiting" (the job runner calls again later), for up to VIDEO_WAIT_MS.
 * Ends within limits.publishMs, so a slow Facebook can't keep the job run going until it's stopped.
 */
export async function publishToFacebook(input: FbPublishInput, limits: FbTimeLimits = FB_TIME_LIMITS): Promise<FbPublishResult> {
  const clock = publishClock(limits.publishMs, outOfTime);
  const plan = fbPostType(input.format, input.media);
  if ("error" in plan) throw new FacebookError(plan.error, "client", 400);
  const page = await publishingToken(input.token, input.account.platformAccountId, () => clock.timeoutFor(limits.readMs));
  const print = fingerprint(input);
  // An earlier attempt at this same version of the post (an edit makes it a new one).
  const earlier = input.state?.fingerprint === print ? input.state : null;

  // 1. An earlier attempt began: check whether it went live after all.
  if (earlier) {
    const found = await findEarlierPost(input, page, earlier, clock, limits);
    if (found) return found;
    // Held up too long to post now. The attempt stays saved, so a new time looks for it again first.
    if (input.recoverOnly) return { kind: "not_published" };
    // Its video upload went unanswered: Facebook may still post that video, so it isn't sent again.
    if (earlier.unconfirmedAt) return awaitUnansweredVideo(input, earlier, earlier.unconfirmedAt);
  }
  if (input.recoverOnly) return { kind: "not_published" };

  // 2. Record the attempt before posting, so a lost reply can be recognised next time. A video keeps the
  // first attempt's start, so the check above also covers what earlier attempts may have posted. A video
  // is also noted as sent, until Facebook answers with an error: while Facebook is still processing a
  // video, the check above can't see it yet.
  const now = new Date().toISOString();
  // Only a video keeps the first attempt's start: Facebook may still be processing an earlier upload.
  // Other posts appear at once, and a long look-back could match an older post with the same text (a
  // recurring post's earlier copy) and record it as this one.
  const attempt: FbPublishState = { contentId: input.contentId, fingerprint: print, startedAt: plan.type === "video" ? (earlier?.startedAt ?? now) : now, type: plan.type };
  await input.saveState(plan.type === "video" ? { ...attempt, unconfirmedAt: now } : attempt);
  let postId: string;
  try {
    postId = await createPost(input, page, plan.type, clock, limits);
  } catch (err) {
    if (err instanceof FacebookError && err.status >= 400 && err.status < 500) {
      // Facebook refused the post: nothing went live, so the next attempt needn't look for it.
      await input.saveState(null);
    } else if (plan.type === "video") {
      // No answer: Facebook may still post the video once it has processed it. It stays noted as sent,
      // so retries look for it (step 1) instead of uploading it again.
      if (err instanceof FacebookError && err.noReply) {
        throw new FacebookError(
          "Facebook didn't confirm the video upload. It may still appear on the Page once Facebook has processed it, so RF Media will look for it there instead of uploading it again.",
          "server",
          0,
          null,
          VIDEO_RECHECK_MS,
          true,
        );
      }
      // It wasn't sent, or Facebook answered with an error: the next attempt may upload it again.
      await input.saveState(attempt);
    }
    throw err;
  }
  // The saved attempt is kept, here and when an earlier post was found: until the job runner has stored
  // the post's ID, it's what lets a retry find this post instead of posting it again (if the run is
  // stopped, or the database write fails). After that, nothing reads it.
  return { kind: "published", postId, url: await permalink(page, postId, () => clock.timeoutFor(limits.readMs)), recovered: false };
}
