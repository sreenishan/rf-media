/**
 * Profile image URLs from platform APIs (pure). Only https URLs on each platform's own image hosts
 * are kept, so a stored URL can't point the browser anywhere else.
 */
const HOSTS: Record<string, string[]> = {
  linkedin: ["licdn.com"],
  facebook: ["fbcdn.net", "facebook.com", "fbsbx.com"],
  instagram: ["cdninstagram.com", "fbcdn.net"],
  youtube: ["ggpht.com", "googleusercontent.com", "ytimg.com"],
  x: ["twimg.com"],
};

export function safeProfileImage(url: unknown, platform: string): string | null {
  if (typeof url !== "string" || url.length > 2000) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const allowed = HOSTS[platform] ?? [];
  const host = u.hostname.toLowerCase();
  return allowed.some((h) => host === h || host.endsWith(`.${h}`)) ? u.toString() : null;
}
