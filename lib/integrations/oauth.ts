import "server-only";
import { env } from "@/lib/env";
import { getPlatform, type PlatformId } from "@/lib/platforms";
import { parseProducts, scopesForProducts } from "@/lib/integrations/linkedin-parse";
import { discoverAccounts } from "@/lib/integrations/linkedin";

/**
 * Official OAuth 2.0 integrations. Each provider stays disabled until its client credentials
 * are configured. Endpoint versions should be reviewed against current platform docs before launch.
 */
type ProviderConfig = {
  authorizeUrl: string;
  tokenUrl: string;
  clientId?: string;
  clientSecret?: string;
  scopeSeparator: string;
  extraAuthParams?: Record<string, string>;
};

const META_VERSION = "v21.0";

function providerFor(platform: PlatformId): ProviderConfig | null {
  const meta = getPlatform(platform);
  switch (meta.oauthProvider) {
    case "meta":
      return {
        authorizeUrl: `https://www.facebook.com/${META_VERSION}/dialog/oauth`,
        tokenUrl: `https://graph.facebook.com/${META_VERSION}/oauth/access_token`,
        clientId: env.META_APP_ID,
        clientSecret: env.META_APP_SECRET,
        scopeSeparator: ",",
      };
    case "linkedin":
      return {
        authorizeUrl: "https://www.linkedin.com/oauth/v2/authorization",
        tokenUrl: "https://www.linkedin.com/oauth/v2/accessToken",
        clientId: env.LINKEDIN_CLIENT_ID,
        clientSecret: env.LINKEDIN_CLIENT_SECRET,
        scopeSeparator: " ",
      };
    case "google":
      return {
        authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
        tokenUrl: "https://oauth2.googleapis.com/token",
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        scopeSeparator: " ",
        extraAuthParams: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" },
      };
    default:
      return null;
  }
}

/** Scopes shown in the connect dialog, with the reason each is requested. */
export function requestedScopes(platform: PlatformId): { scope: string; reason: string }[] {
  if (platform === "linkedin") return scopesForProducts(parseProducts(env.LINKEDIN_PRODUCTS));
  return getPlatform(platform).scopes;
}

function scopesFor(platform: PlatformId): string[] {
  const meta = getPlatform(platform);
  return requestedScopes(platform).flatMap((s) =>
    s.scope.split(" ").map((sc) => (meta.oauthProvider === "google" ? `https://www.googleapis.com/auth/${sc}` : sc)),
  );
}

export type IntegrationStatus = {
  platform: PlatformId;
  oauthConfigured: boolean;
  publishingVerified: boolean;
  reason: string | null;
};

export function integrationStatus(platform: PlatformId): IntegrationStatus {
  const provider = providerFor(platform);
  const verified = env.FEATURE_PUBLISHING_PLATFORMS.split(",").map((s) => s.trim()).includes(platform);
  if (!provider) return { platform, oauthConfigured: false, publishingVerified: false, reason: "Integration planned — requires platform app review." };
  if (!provider.clientId || !provider.clientSecret) {
    return { platform, oauthConfigured: false, publishingVerified: false, reason: "OAuth app credentials are not configured in this environment." };
  }
  return { platform, oauthConfigured: true, publishingVerified: verified, reason: null };
}

export const redirectUri = (platform: PlatformId) => new URL(`/api/oauth/${platform}/callback`, env.APP_URL).toString();

export function buildAuthorizeUrl(platform: PlatformId, state: string): string {
  const p = providerFor(platform);
  if (!p?.clientId) throw new Error("Integration not configured");
  const url = new URL(p.authorizeUrl);
  url.searchParams.set("client_id", p.clientId);
  url.searchParams.set("redirect_uri", redirectUri(platform));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("state", state);
  url.searchParams.set("scope", scopesFor(platform).join(p.scopeSeparator));
  for (const [k, v] of Object.entries(p.extraAuthParams ?? {})) url.searchParams.set(k, v);
  return url.toString();
}

export type TokenSet = { accessToken: string; refreshToken?: string; expiresAt?: Date; scopes: string[] };

export async function exchangeCode(platform: PlatformId, code: string): Promise<TokenSet> {
  const p = providerFor(platform);
  if (!p?.clientId || !p.clientSecret) throw new Error("Integration not configured");
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri(platform),
    client_id: p.clientId,
    client_secret: p.clientSecret,
  });
  const res = await fetch(p.tokenUrl, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  if (!res.ok) throw new Error(`Token exchange failed (${res.status})`);
  const json = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string };
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: json.expires_in ? new Date(Date.now() + json.expires_in * 1000) : undefined,
    scopes: json.scope ? json.scope.split(/[ ,]+/) : scopesFor(platform),
  };
}

export async function refreshToken(platform: PlatformId, refresh: string): Promise<TokenSet> {
  const p = providerFor(platform);
  if (!p?.clientId || !p.clientSecret) throw new Error("Integration not configured");
  const body = new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh, client_id: p.clientId, client_secret: p.clientSecret });
  const res = await fetch(p.tokenUrl, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  if (!res.ok) throw new Error(`Token refresh failed (${res.status})`);
  const json = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string };
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? refresh,
    expiresAt: json.expires_in ? new Date(Date.now() + json.expires_in * 1000) : undefined,
    scopes: json.scope ? json.scope.split(/[ ,]+/) : [],
  };
}

export type ExternalProfile = { platformAccountId: string; username: string; displayName: string; accountType: string; imageUrl?: string | null };

/** Identify the connected account. Only identifiers are stored — never passwords. */
export async function fetchProfile(platform: PlatformId, accessToken: string, grantedScopes: string[] = []): Promise<ExternalProfile[]> {
  const auth = { Authorization: `Bearer ${accessToken}` };
  // LinkedIn: the member's profile, plus Company Pages they administer when Community Management is approved.
  if (platform === "linkedin") return discoverAccounts(accessToken, grantedScopes);
  if (platform === "youtube") {
    const res = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: auth });
    if (!res.ok) throw new Error(`YouTube channel request failed (${res.status})`);
    const j = (await res.json()) as { items?: { id: string; snippet: { title: string; customUrl?: string; thumbnails?: { default?: { url?: string } } } }[] };
    return (j.items ?? []).map((c) => ({ platformAccountId: c.id, username: c.snippet.customUrl ?? c.id, displayName: c.snippet.title, accountType: "channel", imageUrl: c.snippet.thumbnails?.default?.url ?? null }));
  }
  if (platform === "facebook" || platform === "instagram") {
    const fields = platform === "instagram" ? "name,instagram_business_account{id,username,name,profile_picture_url}" : "name,id,picture{url}";
    const res = await fetch(`https://graph.facebook.com/${META_VERSION}/me/accounts?fields=${fields}`, { headers: auth });
    if (!res.ok) throw new Error(`Meta pages request failed (${res.status})`);
    const j = (await res.json()) as {
      data?: { id: string; name: string; picture?: { data?: { url?: string } }; instagram_business_account?: { id: string; username: string; name?: string; profile_picture_url?: string } }[];
    };
    if (platform === "facebook") return (j.data ?? []).map((pg) => ({ platformAccountId: pg.id, username: pg.name, displayName: pg.name, accountType: "page", imageUrl: pg.picture?.data?.url ?? null }));
    return (j.data ?? [])
      .filter((pg) => pg.instagram_business_account)
      .map((pg) => ({
        platformAccountId: pg.instagram_business_account!.id,
        username: pg.instagram_business_account!.username,
        displayName: pg.instagram_business_account!.name ?? pg.instagram_business_account!.username,
        accountType: "business",
        imageUrl: pg.instagram_business_account!.profile_picture_url ?? null,
      }));
  }
  throw new Error("Unsupported platform");
}
