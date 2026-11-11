import "server-only";
import { env } from "@/lib/env";
import { getPlatform, type PlatformId } from "@/lib/platforms";
import { parseProducts, scopesForProducts } from "@/lib/integrations/linkedin-parse";
import { discoverAccounts } from "@/lib/integrations/linkedin";
import { exchangeInstagramCode, fetchInstagramProfile } from "@/lib/integrations/instagram";
import { exchangeFacebookCode, fetchFacebookPages } from "@/lib/integrations/facebook";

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
  /** The permissions come from a configuration on the provider's side (config_id), so no scope is sent. */
  configured?: boolean;
};

function providerFor(platform: PlatformId): ProviderConfig | null {
  const meta = getPlatform(platform);
  switch (meta.oauthProvider) {
    case "meta": {
      // Facebook Pages. With Facebook Login for Business (the default), a configuration that issues user
      // access tokens (FACEBOOK_CONFIG_ID) sets the permissions. Such an app can't complete a sign-in that
      // only lists scopes, so without the configuration Connect stays off, even though the Meta app ID
      // and secret are there for Instagram. Apps with the classic Facebook Login product opt in to
      // sending the scopes instead (FACEBOOK_LOGIN=classic).
      const classic = env.FACEBOOK_LOGIN === "classic";
      const configId = classic ? undefined : env.FACEBOOK_CONFIG_ID;
      return {
        authorizeUrl: `https://www.facebook.com/${env.INSTAGRAM_API_VERSION}/dialog/oauth`,
        tokenUrl: `https://graph.facebook.com/${env.INSTAGRAM_API_VERSION}/oauth/access_token`,
        clientId: classic || configId ? env.META_APP_ID : undefined,
        clientSecret: env.META_APP_SECRET,
        scopeSeparator: ",",
        ...(configId && { extraAuthParams: { config_id: configId }, configured: true }),
      };
    }
    case "instagram":
      // Unified login: Facebook Login for Business with the app's Instagram configuration. The
      // configuration (config_id) sets the permissions, so no scope is sent. Meta app ID and secret.
      return {
        authorizeUrl: `https://www.facebook.com/${env.INSTAGRAM_API_VERSION}/dialog/oauth`,
        tokenUrl: `https://graph.facebook.com/${env.INSTAGRAM_API_VERSION}/oauth/access_token`,
        clientId: env.INSTAGRAM_CONFIG_ID ? env.META_APP_ID : undefined,
        clientSecret: env.META_APP_SECRET,
        scopeSeparator: ",",
        // Meta requires override_default_response_type for configurations that issue system-user tokens.
        extraAuthParams: { config_id: env.INSTAGRAM_CONFIG_ID ?? "", override_default_response_type: "true" },
        configured: true,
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
  /** Not connectable yet in this product, whatever the credentials: shown as Planned, with no Connect button. */
  planned?: boolean;
};

/**
 * Platforms whose sign-in exists but that can't do anything useful yet (no publishing or analytics
 * adapter), so Connect stays off. None at the moment.
 */
const CONNECT_NOT_READY: Partial<Record<PlatformId, string>> = {};

export function integrationStatus(platform: PlatformId): IntegrationStatus {
  const provider = providerFor(platform);
  const verified = env.FEATURE_PUBLISHING_PLATFORMS.split(",").map((s) => s.trim()).includes(platform);
  if (!provider) return { platform, oauthConfigured: false, publishingVerified: false, reason: "Integration planned — requires platform app review." };
  if (CONNECT_NOT_READY[platform]) return { platform, oauthConfigured: false, publishingVerified: false, reason: CONNECT_NOT_READY[platform], planned: true };
  if (!provider.clientId || !provider.clientSecret) {
    // The Meta app ID and secret alone (set for Instagram) aren't enough for Pages: say what's missing.
    if (platform === "facebook" && env.META_APP_ID && env.META_APP_SECRET) {
      const reason = "Facebook Pages need their own Facebook Login for Business configuration (FACEBOOK_CONFIG_ID). See docs/facebook-setup.md.";
      return { platform, oauthConfigured: false, publishingVerified: false, reason };
    }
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
  if (!p.configured) url.searchParams.set("scope", scopesFor(platform).join(p.scopeSeparator));
  for (const [k, v] of Object.entries(p.extraAuthParams ?? {})) url.searchParams.set(k, v);
  return url.toString();
}

export type TokenSet = { accessToken: string; refreshToken?: string; expiresAt?: Date; scopes: string[] };

export async function exchangeCode(platform: PlatformId, code: string): Promise<TokenSet> {
  const p = providerFor(platform);
  if (!p?.clientId || !p.clientSecret) throw new Error("Integration not configured");
  if (platform === "instagram") return exchangeInstagramCode({ code, redirectUri: redirectUri(platform), clientId: p.clientId, clientSecret: p.clientSecret, fallbackScopes: scopesFor(platform) });
  if (platform === "facebook") return exchangeFacebookCode({ code, redirectUri: redirectUri(platform), clientId: p.clientId, clientSecret: p.clientSecret, fallbackScopes: scopesFor(platform) });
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
  if (platform === "instagram") return fetchInstagramProfile(accessToken);
  if (platform === "facebook") return fetchFacebookPages(accessToken);
  throw new Error("Unsupported platform");
}
