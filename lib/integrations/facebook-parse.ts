/**
 * Facebook Page publishing rules and response parsing (pure: safe for client and server, no secrets).
 * Endpoints follow the Pages API (graph.facebook.com, same Graph API version as Instagram):
 * https://developers.facebook.com/docs/pages-api/posts
 */

/** Needed to publish to a Page. Without it, the Page's posts go through the reminder workflow. */
export const FB_PUBLISH_SCOPE = "pages_manage_posts";
/** The Page task a person needs for RF Media to post as the Page. */
export const FB_CREATE_TASK = "CREATE_CONTENT";

/**
 * Facebook's photo rules (Page photos reference): JPEG, PNG, GIF, BMP or TIFF, at most 10 MB.
 * Other photos (WebP) and anything over the size are converted to JPEG before upload.
 */
export const FB_LIMITS = {
  imageBytes: 10 * 1024 * 1024,
  imageTypes: ["image/jpeg", "image/png", "image/gif", "image/bmp", "image/tiff"],
  /** Converted photos are scaled down to this width at most; Facebook resizes larger photos anyway. */
  imageMaxWidth: 2048,
};

export type FbMediaFacts = { fileName?: string; mimeType: string; sizeBytes?: number | null };
export type FbPostType = "text" | "photo" | "album" | "video";

const isVideo = (m: Pick<FbMediaFacts, "mimeType">) => m.mimeType.startsWith("video/");

/**
 * Which kind of Page post a draft becomes: no media is a text post, one photo a photo post, several
 * photos one post with all of them, and one video a video post. Facebook can't mix videos with
 * photos in one post, or put several videos in one post.
 */
export function fbPostType(format: string, media: Pick<FbMediaFacts, "mimeType">[]): { type: FbPostType } | { error: string } {
  const videos = media.filter(isVideo).length;
  if (format === "video") {
    if (media.length !== 1 || videos !== 1) return { error: "A Facebook video post is a single video. Choose one video, or change the format to a single post." };
    return { type: "video" };
  }
  if (!media.length) return { type: "text" };
  if (videos && media.length > 1) return { error: "Facebook can't put a video and other files in one post. Post the video on its own, or use only photos." };
  if (videos) return { type: "video" };
  return { type: media.length === 1 ? "photo" : "album" };
}

/**
 * Media rules for posts RF Media publishes to a Page. When the post goes through the reminder
 * workflow, the person posts by hand, so the same findings are only warnings.
 */
export function facebookMediaIssues(format: string, media: FbMediaFacts[], direct: boolean): { level: "error" | "warning"; message: string }[] {
  const plan = fbPostType(format, media);
  if ("error" in plan) return [{ level: direct ? "error" : "warning", message: plan.error }];
  const out: { level: "error" | "warning"; message: string }[] = [];
  media.forEach((m, i) => {
    const name = m.fileName ? `“${m.fileName}”` : media.length > 1 ? `Item ${i + 1}` : "The photo";
    if (m.mimeType === "image/gif") out.push({ level: "warning", message: `${name} is a GIF: Facebook may show it as a still photo.` });
  });
  return out;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const idOf = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");

/** `tasks` is null when Facebook's reply left the field out (older replies may), and a list otherwise. */
export type FbPage = { id: string; name: string; pictureUrl: string | null; tasks: string[] | null };

/**
 * Whether the person who signed in can post as the Page. Meta lists what they may do on it as tasks
 * (ADVERTISE, ANALYZE, CREATE_CONTENT, MESSAGING, MODERATE, MANAGE), and posting needs CREATE_CONTENT.
 * A reply without the field says nothing either way, so the Page isn't turned away for it.
 * https://developers.facebook.com/docs/pages-api/overview#tasks
 */
export const fbPageCanPost = (page: Pick<FbPage, "tasks">) => page.tasks === null || page.tasks.includes(FB_CREATE_TASK);

/** /me/accounts: the Pages the person manages and shared with RF Media. */
export function parsePages(json: unknown): FbPage[] {
  const rows = isObj(json) && Array.isArray(json.data) ? json.data : [];
  return rows
    .filter(isObj)
    .map((r) => {
      const pic = isObj(r.picture) && isObj(r.picture.data) && typeof r.picture.data.url === "string" ? r.picture.data.url : null;
      const tasks = Array.isArray(r.tasks) ? r.tasks.filter((t): t is string => typeof t === "string") : null;
      return { id: idOf(r.id), name: typeof r.name === "string" ? r.name : idOf(r.id), pictureUrl: pic, tasks };
    })
    .filter((p) => p.id);
}

/** /{page-id}?fields=access_token: the Page's own token, derived from the person's token. */
export function parsePageToken(json: unknown): string | null {
  return isObj(json) && typeof json.access_token === "string" && json.access_token ? json.access_token : null;
}

/**
 * Publishing progress saved on the post: when the first attempt at this version of the post began, and
 * what was being posted. A retry uses it to look for a post that went live although the reply was lost,
 * so it isn't posted twice.
 */
export type FbPublishState = {
  contentId: string;
  fingerprint: string;
  startedAt: string;
  type: FbPostType;
  /**
   * When a video upload was sent. While it's set, retries only look for that video and don't upload it
   * again: Facebook may still post a video whose upload went unanswered (a timeout or a dropped
   * connection) once it has processed it. Cleared when the upload didn't go out after all, when Facebook
   * answers it with an error, and when retries have waited long enough for the video.
   */
  unconfirmedAt?: string;
};

const isTime = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));

export function parseFbPublishState(json: unknown, contentId: string): FbPublishState | null {
  if (!isObj(json) || json.contentId !== contentId) return null;
  const { fingerprint, startedAt, type, unconfirmedAt } = json;
  if (typeof fingerprint !== "string" || !isTime(startedAt)) return null;
  if (type !== "text" && type !== "photo" && type !== "album" && type !== "video") return null;
  return { contentId, fingerprint, startedAt, type, ...(isTime(unconfirmedAt) ? { unconfirmedAt } : {}) };
}

/** A recent Page post or video, as /published_posts and /videos list them. */
export type FbRecent = { id: string; text: string; createdAt: number; url: string | null };

export function parseRecent(json: unknown, textField: "message" | "description"): FbRecent[] {
  const rows = isObj(json) && Array.isArray(json.data) ? json.data : [];
  return rows.filter(isObj).flatMap((r) => {
    const id = idOf(r.id);
    const created = typeof r.created_time === "string" ? Date.parse(r.created_time.replace(/([+-]\d{2})(\d{2})$/, "$1:$2")) : NaN;
    if (!id || Number.isNaN(created)) return [];
    const text = typeof r[textField] === "string" ? (r[textField] as string) : "";
    const link = typeof r.permalink_url === "string" ? r.permalink_url : null;
    return [{ id, text, createdAt: created, url: safePostUrl(link) }];
  });
}

/** Only Facebook's own https links are stored as a post's link. */
export function safePostUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const full = url.startsWith("/") ? `https://www.facebook.com${url}` : url;
  try {
    const u = new URL(full);
    return u.protocol === "https:" && (u.hostname === "facebook.com" || u.hostname.endsWith(".facebook.com")) ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Captions compared loosely: Facebook may trim or re-space them. */
export const sameText = (a: string, b: string) => {
  const norm = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 200);
  return norm(a) === norm(b);
};
