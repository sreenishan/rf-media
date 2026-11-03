/** Pure UTM helpers (no server dependencies). */

export type UtmParams = {
  source: string;
  medium: string;
  campaign: string;
  content?: string;
  term?: string;
};

export const UTM_KEYS = ["source", "medium", "campaign", "content", "term"] as const;

/** Lower-case, trim, and replace whitespace with underscores so values are stable in analytics tools. */
export function normalizeUtmValue(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_\-.]/g, "");
}

/**
 * Appends UTM parameters to a destination URL, preserving existing query params and hash.
 * Existing utm_* params on the destination are overwritten by the provided ones; empty values are skipped.
 * Throws on invalid or non-http(s) URLs.
 */
export function buildUtmUrl(destination: string, params: Partial<UtmParams>): string {
  const url = new URL(destination.trim());
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Destination must be an http(s) URL");
  for (const key of UTM_KEYS) {
    const raw = params[key];
    if (raw === undefined) continue;
    const value = normalizeUtmValue(raw);
    if (value) url.searchParams.set(`utm_${key}`, value);
    else url.searchParams.delete(`utm_${key}`);
  }
  return url.toString();
}

const MEDIUM_BY_PLATFORM: Record<string, string> = {
  instagram: "social",
  facebook: "social",
  linkedin: "social",
  x: "social",
  tiktok: "social",
  pinterest: "social",
  youtube: "video",
};

/** Sensible defaults for a tracked link derived from campaign name, platform and placement. */
export function suggestUtm(input: { campaignName?: string; platform?: string; placement?: string }): UtmParams {
  const platform = input.platform ? normalizeUtmValue(input.platform) : "social";
  return {
    source: platform || "social",
    medium: MEDIUM_BY_PLATFORM[platform] ?? "social",
    campaign: normalizeUtmValue(input.campaignName ?? "") || "general",
    content: input.placement ? normalizeUtmValue(input.placement) : "",
    term: "",
  };
}

/** Coarse device classification for privacy-preserving click logs. */
export function deviceTypeFromUserAgent(ua: string | null | undefined): "mobile" | "tablet" | "desktop" | "unknown" {
  if (!ua) return "unknown";
  if (/ipad|tablet/i.test(ua)) return "tablet";
  if (/mobi|android|iphone/i.test(ua)) return "mobile";
  return "desktop";
}

/** Referrer host only (never full URL). */
export function referrerHost(referrer: string | null | undefined): string | null {
  if (!referrer) return null;
  try {
    return new URL(referrer).host || null;
  } catch {
    return null;
  }
}
