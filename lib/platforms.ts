/**
 * Platform capability registry (safe for client and server — no secrets).
 * Limits are configuration, not hard-coded assumptions: review against current official docs before launch.
 */
export const PLATFORM_IDS = ["instagram", "facebook", "linkedin", "youtube", "tiktok", "pinterest", "x"] as const;
export type PlatformId = (typeof PLATFORM_IDS)[number];

export const FORMATS = ["post", "carousel", "reel", "short", "video", "story", "article", "pin", "thread"] as const;
export type Format = (typeof FORMATS)[number];

export const FORMAT_LABELS: Record<Format, string> = {
  post: "Single post",
  carousel: "Carousel",
  reel: "Reel",
  short: "Short",
  video: "Video",
  story: "Story",
  article: "Article",
  pin: "Pin",
  thread: "Thread",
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
  oauthProvider: "meta" | "instagram" | "linkedin" | "google" | "x" | null;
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
      { scope: "pages_manage_posts", reason: "Publish posts you schedule and approve" },
      { scope: "publish_video", reason: "Publish videos you schedule and approve" },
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
  youtube: {
    id: "youtube",
    name: "YouTube",
    monogram: "YT",
    color: "#e62117",
    captionLimit: 5000,
    hashtagLimit: 15,
    recommendedHashtags: [1, 3],
    formats: ["short", "video"],
    apiPublishFormats: ["short", "video"],
    media: { maxImageMB: 2, maxVideoMB: 4096, aspectRatios: ["16:9", "9:16"], videoMaxSeconds: 43200 },
    oauthProvider: "google",
    scopes: [
      { scope: "youtube.readonly", reason: "Read your channel and video list" },
      { scope: "yt-analytics.readonly", reason: "Read views, watch time and audience activity" },
      { scope: "youtube.upload", reason: "Upload videos you schedule and approve" },
    ],
    analyticsNotes: "Watch time and audience activity come from the YouTube Analytics API.",
    publishingNotes: "Uploads from unverified API projects are restricted to private visibility by YouTube.",
    docsUrl: "https://developers.google.com/youtube/v3",
  },
  tiktok: {
    id: "tiktok",
    name: "TikTok",
    monogram: "TT",
    color: "#111111",
    captionLimit: 2200,
    hashtagLimit: 20,
    recommendedHashtags: [3, 5],
    formats: ["short", "video"],
    apiPublishFormats: [],
    media: { maxImageMB: 20, maxVideoMB: 4096, aspectRatios: ["9:16"], videoMaxSeconds: 600 },
    oauthProvider: null,
    scopes: [],
    analyticsNotes: "Planned. Requires TikTok developer app review.",
    publishingNotes: "Content Posting API requires an audited app; reminder workflow until then.",
    docsUrl: "https://developers.tiktok.com/",
  },
  pinterest: {
    id: "pinterest",
    name: "Pinterest",
    monogram: "P",
    color: "#bd081c",
    captionLimit: 500,
    hashtagLimit: 20,
    recommendedHashtags: [0, 5],
    formats: ["pin", "video"],
    apiPublishFormats: [],
    media: { maxImageMB: 20, maxVideoMB: 2048, aspectRatios: ["2:3", "1:1", "9:16"], videoMaxSeconds: 900 },
    oauthProvider: null,
    scopes: [],
    analyticsNotes: "Planned.",
    publishingNotes: "Planned; reminder workflow until the integration is reviewed.",
    docsUrl: "https://developers.pinterest.com/",
  },
  x: {
    id: "x",
    name: "X",
    monogram: "X",
    color: "#18181b",
    captionLimit: 280,
    hashtagLimit: 5,
    recommendedHashtags: [0, 2],
    formats: ["post", "thread", "video"],
    apiPublishFormats: ["post"],
    media: { maxImageMB: 5, maxVideoMB: 512, aspectRatios: ["16:9", "1:1"], videoMaxSeconds: 140 },
    // OAuth 2.0 with PKCE (see docs/x-setup.md). offline.access gives a refresh token: X access tokens last 2 hours.
    oauthProvider: "x",
    scopes: [
      { scope: "tweet.read", reason: "Read posts (X requires it alongside reading your profile)" },
      { scope: "users.read", reason: "Identify the account that connects" },
      { scope: "tweet.write", reason: "Publish posts you schedule and approve" },
      { scope: "media.write", reason: "Upload the photos in posts you schedule" },
      { scope: "offline.access", reason: "Stay connected without signing in again every 2 hours" },
    ],
    analyticsNotes: "Analytics import for X isn't built yet: RF Media tracks posts it publishes, but doesn't import their views or engagement.",
    publishingNotes:
      "Text posts and posts with up to 4 photos publish directly (JPEG, PNG, GIF or WebP up to 5 MB; other photos are converted to JPEG). Threads and videos use the reminder workflow. Posting needs an X API access level that allows it.",
    docsUrl: "https://docs.x.com/x-api",
  },
};

export const platformList = PLATFORM_IDS.map((id) => PLATFORMS[id]);

export function getPlatform(id: string): PlatformMeta {
  return PLATFORMS[(PLATFORM_IDS as readonly string[]).includes(id) ? (id as PlatformId) : "instagram"];
}
