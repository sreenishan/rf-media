/**
 * What each connected account can do today, in plain language (pure). Mirrors the real code paths:
 * publishRoute (lib/integrations/adapters), the LinkedIn sync's scope checks, and which platform
 * adapters exist. Never claims a capability the code doesn't have.
 */
import { capabilitiesFromScopes } from "@/lib/integrations/linkedin-parse";
import { IG_INSIGHTS_SCOPE, IG_PUBLISH_SCOPE } from "@/lib/integrations/instagram-parse";
import { FB_PUBLISH_SCOPE, FB_VIDEO_SCOPE } from "@/lib/integrations/facebook-parse";
import { X_MEDIA_SCOPE, X_POST_SCOPE } from "@/lib/integrations/x-parse";
import { FORMAT_LABELS, getPlatform, type Format } from "@/lib/platforms";

/** Platforms whose publishing adapter is built (others always get reminders). */
export const PUBLISH_ADAPTERS = new Set(["linkedin", "instagram", "facebook", "x"]);
/** Platforms whose analytics import is built. */
export const ANALYTICS_ADAPTERS = new Set(["linkedin", "instagram"]);

/**
 * Whether the account granted the platform's posting permission. Without it a direct post would be
 * refused, so the account's posts get reminders instead. `missing` names the permission.
 */
export function postingPermission(a: { platform: string; accountType: string; grantedScopes: string[] }): { ok: true } | { ok: false; missing: string } {
  if (a.platform === "linkedin") {
    const li = capabilitiesFromScopes(a.grantedScopes);
    const org = a.accountType === "organization";
    return (org ? li.publishOrg : li.publishMember) ? { ok: true } : { ok: false, missing: org ? "w_organization_social" : "w_member_social" };
  }
  if (a.platform === "instagram") return a.grantedScopes.includes(IG_PUBLISH_SCOPE) ? { ok: true } : { ok: false, missing: IG_PUBLISH_SCOPE };
  if (a.platform === "facebook") return a.grantedScopes.includes(FB_PUBLISH_SCOPE) ? { ok: true } : { ok: false, missing: FB_PUBLISH_SCOPE };
  if (a.platform === "x") return a.grantedScopes.includes(X_POST_SCOPE) ? { ok: true } : { ok: false, missing: X_POST_SCOPE };
  return { ok: true };
}

export type CapabilityLevel = "yes" | "partial" | "no" | "simulated";
export type Capability = { key: "publishing" | "analytics" | "history"; label: string; level: CapabilityLevel; summary: string; reason: string };

export type CapabilityAccount = {
  platform: string;
  accountType: string;
  isDemo: boolean;
  connectionStatus: string;
  grantedScopes: string[];
  tokenExpiresAt: Date | null;
  hasRefreshToken: boolean;
};

const list = (formats: string[]) => formats.map((f) => FORMAT_LABELS[f as Format] ?? f).join(", ");

/** env.uploadsEnabled: whether file storage is set up (Instagram posts always need a photo or video). */
export function accountCapabilities(a: CapabilityAccount, env: { publishingVerified: boolean; uploadsEnabled?: boolean }): Capability[] {
  const p = getPlatform(a.platform);
  if (a.isDemo) {
    return [
      { key: "publishing", label: "Publishing", level: "simulated", summary: "Simulated", reason: "Demo account: scheduled posts are marked as published, but nothing is sent to a platform." },
      { key: "analytics", label: "Analytics", level: "simulated", summary: "Sample data", reason: "Numbers are generated sample data, not real results." },
      { key: "history", label: "Past posts", level: "simulated", summary: "Sample posts", reason: "Past posts are sample data." },
    ];
  }
  if (a.connectionStatus !== "connected") {
    const why = a.connectionStatus === "disconnected" ? "This account is disconnected." : "Access expired or was revoked. Reconnect it to continue.";
    return [
      { key: "publishing", label: "Publishing", level: "no", summary: "Paused", reason: `${why} Scheduled posts for it won't publish.` },
      { key: "analytics", label: "Analytics", level: "no", summary: "Paused", reason: `${why} Analytics stop updating.` },
      { key: "history", label: "Past posts", level: "no", summary: "Paused", reason: why },
    ];
  }

  const li = a.platform === "linkedin" ? capabilitiesFromScopes(a.grantedScopes) : null;
  const org = a.accountType === "organization";

  // Publishing
  let publishing: Capability;
  const direct = p.apiPublishFormats;
  const reminderFormats = p.formats.filter((f) => !direct.includes(f));
  const permission = postingPermission(a);
  if (!PUBLISH_ADAPTERS.has(a.platform)) {
    publishing = { key: "publishing", label: "Publishing", level: "no", summary: "Reminder only", reason: `Direct publishing to ${p.name} isn't built yet (it needs ${p.name}'s app review). At the scheduled time you get a reminder with the post ready to paste.` };
  } else if (!permission.ok) {
    publishing = { key: "publishing", label: "Publishing", level: "no", summary: "Reminder only", reason: `The posting permission (${permission.missing}) wasn't granted. Reconnect and allow posting to publish directly.` };
  } else if (!env.publishingVerified) {
    publishing = { key: "publishing", label: "Publishing", level: "no", summary: "Reminder only", reason: `Direct publishing to ${p.name} is built but not switched on in this environment yet. Until then you get a reminder with the post ready to paste.` };
  } else if (a.platform === "instagram" && env.uploadsEnabled === false) {
    publishing = { key: "publishing", label: "Publishing", level: "no", summary: "Needs file storage", reason: "Every Instagram post needs a photo or video, and file storage isn't set up in this environment yet." };
  } else {
    publishing = {
      key: "publishing",
      label: "Publishing",
      level: reminderFormats.length ? "partial" : "yes",
      summary: "Direct",
      reason: `${list(direct)} posts publish automatically and are marked published only after ${p.name} confirms.${reminderFormats.length ? ` ${list(reminderFormats)} posts get a reminder instead.` : ""}${a.platform === "instagram" ? " Instagram allows about 50 posts a day from apps." : ""}${a.platform === "facebook" ? facebookNote(a.grantedScopes, env.uploadsEnabled) : ""}${a.platform === "x" ? xNote(a.grantedScopes, env.uploadsEnabled) : ""}`,
    };
  }

  // Analytics
  let analytics: Capability;
  if (a.platform === "x") {
    analytics = { key: "analytics", label: "Analytics", level: "no", summary: "Not yet", reason: "Importing X analytics isn't built yet. Posts published through RF Media are tracked, without their views or engagement." };
  } else if (!ANALYTICS_ADAPTERS.has(a.platform)) {
    analytics = { key: "analytics", label: "Analytics", level: "no", summary: "Not yet", reason: `Importing ${p.name} analytics isn't built yet (it needs ${p.name}'s app review). Only posts published through RF Media are tracked.` };
  } else if (a.platform === "instagram") {
    analytics = a.grantedScopes.includes(IG_INSIGHTS_SCOPE)
      ? { key: "analytics", label: "Analytics", level: "yes", summary: "Imported daily", reason: "Daily reach, views and follower count, plus each post's reach, views, likes, comments, saves and shares, are imported every day." }
      : { key: "analytics", label: "Analytics", level: "partial", summary: "Posts only", reason: "Posts are imported with their like and comment counts. Reach and views need the insights permission: reconnect and allow it." };
  } else if (org) {
    analytics = li?.organizations
      ? { key: "analytics", label: "Analytics", level: "yes", summary: "Imported daily", reason: "Daily page stats, follower history and per-post stats are imported every day." }
      : { key: "analytics", label: "Analytics", level: "no", summary: "Needs approval", reason: "Company Page analytics need LinkedIn's Community Management API, which hasn't been granted to this app yet." };
  } else {
    analytics = li?.memberAnalytics
      ? { key: "analytics", label: "Analytics", level: "partial", summary: "Imported daily", reason: "Daily profile totals are imported every day, plus stats for posts published through RF Media." }
      : { key: "analytics", label: "Analytics", level: "no", summary: "Needs approval", reason: "Personal profile analytics need LinkedIn's approval for post analytics (r_member_postAnalytics)." };
  }

  // Past posts
  let history: Capability;
  if (a.platform === "instagram") {
    history = { key: "history", label: "Past posts", level: "yes", summary: "Imported", reason: "Posts and reels from the last 180 days are imported with their results. Stories aren't: Instagram keeps their stats for only 24 hours." };
  } else if (a.platform !== "linkedin") {
    history = { key: "history", label: "Past posts", level: "no", summary: "Not yet", reason: `Importing past ${p.name} posts isn't built yet.` };
  } else if (org) {
    history = li?.readOrgPosts
      ? { key: "history", label: "Past posts", level: "yes", summary: "Imported", reason: "The page's posts are imported with their stats." }
      : { key: "history", label: "Past posts", level: "no", summary: "Needs approval", reason: "Listing the page's posts needs r_organization_social, which wasn't granted." };
  } else {
    history = { key: "history", label: "Past posts", level: "no", summary: "Not available", reason: "LinkedIn doesn't let apps list a personal profile's posts. Posts published through RF Media are tracked." };
  }

  return [publishing, analytics, history];
}

/** What a Facebook Page can't post directly, given its permissions and file storage. */
function facebookNote(scopes: string[], uploadsEnabled: boolean | undefined) {
  if (uploadsEnabled === false) return " Photos and videos need file storage, which isn't set up in this environment yet, so only text posts publish directly.";
  return scopes.includes(FB_VIDEO_SCOPE) ? "" : ` Videos get a reminder: the ${FB_VIDEO_SCOPE} permission wasn't granted.`;
}

/** What an X account can't post directly, given its permissions and file storage. */
function xNote(scopes: string[], uploadsEnabled: boolean | undefined) {
  if (uploadsEnabled === false) return " Photos need file storage, which isn't set up in this environment yet, so only text posts publish directly.";
  if (!scopes.includes(X_MEDIA_SCOPE)) return ` Posts with photos get a reminder: the ${X_MEDIA_SCOPE} permission wasn't granted.`;
  return " Posts can have up to 4 photos; videos get a reminder.";
}

/** A warning when access will lapse soon and can't be renewed automatically. */
export function tokenWarning(a: Pick<CapabilityAccount, "isDemo" | "connectionStatus" | "tokenExpiresAt" | "hasRefreshToken">, now = new Date()): string | null {
  if (a.isDemo || a.connectionStatus !== "connected" || !a.tokenExpiresAt || a.hasRefreshToken) return null;
  const days = Math.ceil((a.tokenExpiresAt.getTime() - now.getTime()) / 86400_000);
  if (days > 14) return null;
  return days <= 0 ? "Access has expired. Reconnect to keep publishing and syncing." : `Access expires in ${days} day${days === 1 ? "" : "s"} and can't renew itself. Reconnect before then.`;
}
