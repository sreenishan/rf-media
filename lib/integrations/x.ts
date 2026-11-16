import "server-only";
import type { SocialAccount } from "@prisma/client";
import { getObject } from "@/lib/media";
import { stringList } from "@/lib/json";
import {
  buildTweetBody, classifyXStatus, parseXUser, tweetUrl, xErrorDetail, xRetryAfterMs, xTextLength, X_IMAGE_TYPES, X_LIMITS, X_MEDIA_SCOPE,
  X_POST_SCOPE, type XErrorKind,
} from "@/lib/integrations/x-parse";

const API = "https://api.x.com";

export class XError extends Error {
  /** retryAfterMs: how long X asked us to wait (rate-limit reset headers), when it said. */
  constructor(message: string, public kind: XErrorKind, public status: number, public retryAfterMs: number | null = null) {
    super(message);
  }
  get retryable() {
    return this.kind === "rate_limit" || this.kind === "server";
  }
}

const isTimeout = (err: unknown) => err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");

type Init = { method?: string; json?: unknown; form?: FormData; timeoutMs?: number };

/**
 * One X API v2 call. Returns parsed JSON. HTTP errors become XError; a network failure or timeout is
 * thrown as it is, so the caller decides whether X may already have acted on the request.
 */
export async function xRequest<T>(token: string, path: string, init: Init = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, ...(init.json !== undefined && { "Content-Type": "application/json" }) },
    body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined),
    signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
  });
  if (!res.ok) {
    const kind = classifyXStatus(res.status);
    let detail: string | null = null;
    try {
      detail = xErrorDetail(await res.json());
    } catch {}
    const reason = detail ? `: ${detail}` : "";
    const msg =
      kind === "auth" ? "X rejected the access token. Reconnect the account."
      : res.status === 402 ? `X refused the request: the X developer account has no API access or credits left for posting${reason}`
      : kind === "permission" ? `X refused the request${reason || " (missing permission or API access level)"}`
      : kind === "rate_limit" ? "X rate limit reached. We'll retry when it resets."
      : kind === "server" ? `X is temporarily unavailable (${res.status}).`
      : `X rejected the request (${res.status})${reason}`;
    throw new XError(msg, kind, res.status, kind === "rate_limit" ? xRetryAfterMs(res.headers) : null);
  }
  const text = res.status === 204 ? "" : await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

/** Network failures before anything was posted are safe to retry. */
async function beforePosting<T>(what: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    if (err instanceof XError) throw err;
    throw new XError(`${what} ${isTimeout(err) ? "timed out" : "failed"}. Nothing was posted; we'll retry.`, "server", 0);
  }
}

// ------------------------------------------------------------------ account

export type XProfile = { platformAccountId: string; username: string; displayName: string; accountType: "user"; imageUrl: string | null };

/** The signed-in X account (OAuth 2.0 user token): GET /2/users/me. */
export async function fetchXProfile(token: string): Promise<XProfile[]> {
  const json = await xRequest<unknown>(token, "/2/users/me?user.fields=profile_image_url,username,name", { timeoutMs: 20_000 });
  const user = parseXUser(json);
  if (!user) throw new XError("X didn't return the account's details.", "server", 502);
  return [{ platformAccountId: user.id, username: user.username, displayName: user.name, accountType: "user", imageUrl: user.imageUrl }];
}

// ------------------------------------------------------------------ publishing

export type XPublishMedia = { storagePath: string; mimeType: string; sizeBytes: number; fileName: string; altText?: string };

/**
 * The bytes to upload for a photo: as stored when X accepts the type and it's within 5 MB, otherwise a
 * JPEG made with sharp (transparent areas become white). A GIF over 5 MB is refused rather than turned
 * into a still photo. Converted copies aren't stored: they go straight to X.
 */
async function photoBytes(m: XPublishMedia): Promise<{ bytes: Buffer; mimeType: string }> {
  const original = await getObject(m.storagePath);
  const size = original.length || m.sizeBytes;
  if ((X_IMAGE_TYPES as readonly string[]).includes(m.mimeType) && size <= X_LIMITS.imageBytes) return { bytes: original, mimeType: m.mimeType };
  if (m.mimeType === "image/gif") throw new XError(`“${m.fileName}” is a GIF over 5 MB, which X doesn't take from apps. Use a smaller GIF.`, "client", 0);
  const fail = () => new XError(`Couldn't convert “${m.fileName}” to a JPEG for X. Upload it as a JPEG or PNG under 5 MB instead.`, "client", 0);
  let sharp: (typeof import("sharp"))["default"];
  try {
    sharp = (await import("sharp")).default;
  } catch {
    throw fail();
  }
  let out: Buffer | null = null;
  try {
    for (const quality of [90, 80, 70]) {
      out = await sharp(original, { animated: false })
        .rotate()
        .resize({ width: X_LIMITS.imageMaxSide, height: X_LIMITS.imageMaxSide, fit: "inside", withoutEnlargement: true })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      if (out.length <= X_LIMITS.imageBytes) break;
    }
  } catch {
    throw fail();
  }
  if (!out || out.length > X_LIMITS.imageBytes) throw fail();
  return { bytes: out, mimeType: "image/jpeg" };
}

/** Simple (one-request) media upload: POST /2/media/upload, multipart. Returns the media ID. */
async function uploadPhoto(token: string, m: XPublishMedia): Promise<string> {
  const { bytes, mimeType } = await photoBytes(m);
  const form = new FormData();
  form.append("media", new Blob([new Uint8Array(bytes)], { type: mimeType }), m.fileName || "photo");
  form.append("media_category", "tweet_image");
  form.append("media_type", mimeType);
  const res = await beforePosting(`Uploading “${m.fileName}” to X`, () =>
    xRequest<{ data?: { id?: string; media_id_string?: string } }>(token, "/2/media/upload", { method: "POST", form, timeoutMs: 120_000 }),
  );
  const id = res?.data?.id ?? res?.data?.media_id_string;
  if (!id) throw new XError("X didn't return a media ID for the photo.", "server", 502);
  if (m.altText) {
    // Alt text is a courtesy: a post without it is better than no post.
    await xRequest(token, "/2/media/metadata", { method: "POST", json: { id, metadata: { alt_text: { text: m.altText.slice(0, X_LIMITS.altText) } } } }).catch((err) =>
      console.warn("[x] alt text not saved", err instanceof Error ? err.message : "unknown error"),
    );
  }
  return id;
}

export type XPublishInput = { account: SocialAccount; token: string; text: string; media: XPublishMedia[] };

/**
 * Publishes a post (text, plus up to 4 photos) and returns X's post ID.
 *
 * X has no idempotency key, so a retry can't be told apart from a new post. Everything up to sending
 * POST /2/tweets (checks, photo uploads) is safe to retry: an unused upload simply expires at X. Once the
 * post request is sent, a timeout or network failure is reported as not retryable, with a message to check
 * the X profile first, so the job never blindly posts twice.
 */
export async function publishToX(input: XPublishInput): Promise<{ id: string; url: string }> {
  const scopes = stringList(input.account.grantedScopes);
  if (!scopes.includes(X_POST_SCOPE)) throw new XError(`Publishing needs the ${X_POST_SCOPE} permission. Reconnect the account.`, "permission", 403);
  if (input.media.some((m) => !m.mimeType.startsWith("image/"))) throw new XError("Video posts to X use the reminder workflow for now.", "client", 400);
  if (input.media.length > X_LIMITS.photos) throw new XError(`X allows up to ${X_LIMITS.photos} photos in a post; this one has ${input.media.length}.`, "client", 400);
  if (input.media.length && !scopes.includes(X_MEDIA_SCOPE)) throw new XError(`Posting photos needs the ${X_MEDIA_SCOPE} permission. Reconnect the account.`, "permission", 403);
  const length = xTextLength(input.text);
  if (length > X_LIMITS.text) throw new XError(`The post is ${length} characters as X counts them; X allows ${X_LIMITS.text}.`, "client", 400);
  if (!input.text.trim() && !input.media.length) throw new XError("The post is empty.", "client", 400);

  const mediaIds: string[] = [];
  for (const m of input.media) mediaIds.push(await uploadPhoto(input.token, m));

  let res: { data?: { id?: string } } | null;
  try {
    res = await xRequest<{ data?: { id?: string } }>(input.token, "/2/tweets", { method: "POST", json: buildTweetBody(input.text, mediaIds), timeoutMs: 45_000 });
  } catch (err) {
    if (err instanceof XError) throw err;
    throw new XError("No response from X after sending the post. Check the X profile before retrying to avoid a duplicate.", "client", 0);
  }
  const id = res?.data?.id;
  if (!id) throw new XError("X did not confirm the post ID. Check the X profile before retrying.", "client", 0);
  return { id, url: tweetUrl(input.account.username, id) };
}
