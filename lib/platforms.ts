/**
 * Platform capability registry (safe for client and server — no secrets).
 * Limits are configuration, not hard-coded assumptions: review against current official docs before launch.
 */
export const PLATFORM_IDS = ["instagram", "facebook", "linkedin"] as const;
export type PlatformId = (typeof PLATFORM_IDS)[number];

export const FORMATS = ["post", "carousel", "reel", "video", "story", "article"] as const;
export type Format = (typeof FORMATS)[number];

export const FORMAT_LABELS: Record<Format, string> = {
  post: "Single post",
  carousel: "Carousel",
  reel: "Reel",
  video: "Video",
  story: "Story",
  article: "Article",
};

export type PlatformMeta = {
  id: PlatformId;
  name: string;
  monogram: string;
  color: string;
  captionLimit: number;
  hashtagLimit: number;
  recommendedHashtags: [number, number];
  formats: Format[];
  /** Formats the official API can publish directly (once the integration is verified). */
  apiPublishFormats: Format[];
  media: { maxImageMB: number; maxVideoMB: number; aspectRatios: string[]; videoMaxSeconds: number };
  oauthProvider: "meta" | "instagram" | "linkedin" | null;
  scopes: { scope: string; reason: string }[];
  analyticsNotes: string;
  publishingNotes: string;
  docsUrl: string;
};

export const PLATFORMS: Record<PlatformId, PlatformMeta> = {
  instagram: {
    id: "instagram",
    name: "Instagram",
    monogram: "IG",
    color: "#d6286f",
    captionLimit: 2200,
    hashtagLimit: 30,
    recommendedHashtags: [3, 8],
    formats: ["post", "carousel", "reel", "story"],
    apiPublishFormats: ["post", "carousel", "reel"],
    media: { maxImageMB: 8, maxVideoMB: 300, aspectRatios: ["1:1", "4:5", "1.91:1", "9:16"], videoMaxSeconds: 900 },
    // Unified login: sign in with Facebook or Instagram; any professional account, no Facebook Page needed.
    // The permissions are set in the Meta app's Instagram configuration; these are what it must include.
    oauthProvider: "instagram",
    scopes: [
      { scope: "instagram_basic", reason: "Read your profile and posts" },
      { scope: "instagram_manage_insights", reason: "Read reach, views and engagement" },
      { scope: "instagram_content_publish", reason: "Publish posts you schedule and approve" },
    ],
    analyticsNotes: "Requires an Instagram professional (business or creator) account. A Facebook Page isn't needed; you can sign in with Instagram or Facebook.",
    publishingNotes:
      "Photos, carousels (2–20 photos and videos) and reels publish directly. Photos are converted to JPEG when needed and must be between 4:5 and 1.91:1. Stories use the reminder workflow. Instagram allows about 50 posts a day from apps.",
    docsUrl: "https://developers.facebook.com/docs/instagram-platform",
  },
  facebook: {
    id: "facebook",
    name: "Facebook Page",
    monogram: "f",
    color: "#1877f2",
    captionLimit: 63206,
    hashtagLimit: 30,
    recommendedHashtags: [0, 3],
    formats: ["post", "video", "reel"],
    apiPublishFormats: ["post", "video"],
    media: { maxImageMB: 10, maxVideoMB: 1024, aspectRatios: ["1:1", "4:5", "16:9", "9:16"], videoMaxSeconds: 14400 },
    oauthProvider: "meta",
    // When FACEBOOK_CONFIG_ID is set (Facebook Login for Business), the configuration sets the
    // permissions instead; these are what it must include.
    scopes: [
      { scope: "pages_show_list", reason: "List Pages you manage" },
      { scope: "pages_read_engagement", reason: "Read your Page and its posts" },
      { scope: "pages_manage_posts", reason: "Publish posts and videos you schedule and approve" },
    ],
    analyticsNotes: "Page insights only; personal profiles are not supported by the API.",
    publishingNotes:
      "Text posts, photos, several photos in one post, and videos publish directly to Pages you manage (not personal profiles). Photos that Facebook doesn't accept, such as WebP, are converted to JPEG. Reels use the reminder workflow.",
    docsUrl: "https://developers.facebook.com/docs/pages-api",
  },
  linkedin: {
    id: "linkedin",
    name: "LinkedIn",
    monogram: "in",
    color: "#0a66c2",
    captionLimit: 3000,
    hashtagLimit: 10,
    recommendedHashtags: [0, 3],
    formats: ["post", "carousel", "video", "article"],
    apiPublishFormats: ["post", "carousel"],
    media: { maxImageMB: 8, maxVideoMB: 200, aspectRatios: ["1:1", "4:5", "1.91:1", "16:9"], videoMaxSeconds: 600 },
    oauthProvider: "linkedin",
    // Requested scopes depend on the LinkedIn products approved for the app (see lib/integrations/linkedin-parse.ts).
    scopes: [
      { scope: "openid profile email", reason: "Identify the member who connects" },
      { scope: "w_member_social", reason: "Publish posts you schedule and approve" },
    ],
    analyticsNotes: "Personal profiles: daily totals and per-post results for posts published here (needs r_member_postAnalytics). Company Pages: full post analytics and followers (needs Community Management API).",
    publishingNotes: "Text, single-image and multi-image posts publish directly. Video and article posts use the reminder workflow.",
    docsUrl: "https://learn.microsoft.com/linkedin/",
  },
};

export const platformList = PLATFORM_IDS.map((id) => PLATFORMS[id]);

export function getPlatform(id: string): PlatformMeta {
  return PLATFORMS[(PLATFORM_IDS as readonly string[]).includes(id) ? (id as PlatformId) : "instagram"];
}

const VIDEO_FORMATS: Format[] = ["reel", "video"];
export const isVideoFormat = (format: string) => (VIDEO_FORMATS as string[]).includes(format);

/**
 * The video format a plan uses for a platform: one it publishes directly (Instagram Reels, Facebook
 * videos), or none where video would only get a reminder (LinkedIn), so that account keeps photo posts.
 */
export function videoFormatFor(platform: string): Format | null {
  const p = getPlatform(platform);
  return VIDEO_FORMATS.find((f) => p.apiPublishFormats.includes(f)) ?? null;
}

/**
 * Whether the platform's adapter can send these files itself. LinkedIn's sends images only, so a LinkedIn
 * post with a video (or any other file) attached gets a reminder, whatever its format. The publish route
 * (lib/integrations/adapters) and the studio's note both use this, so they always agree.
 */
export function mediaPublishesDirectly(platform: string, media: { mimeType: string }[]): boolean {
  return platform !== "linkedin" || media.every((m) => m.mimeType.startsWith("image/"));
}
