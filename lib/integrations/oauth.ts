import "server-only";
import { env } from "@/lib/env";
import { getPlatform, type PlatformId } from "@/lib/platforms";
import { parseProducts, scopesForProducts } from "@/lib/integrations/linkedin-parse";
import { discoverAccounts } from "@/lib/integrations/linkedin";
import { exchangeInstagramCode, fetchInstagramProfile } from "@/lib/integrations/instagram";
import { exchangeFacebookCode, fetchFacebookPages } from "@/lib/integrations/facebook";
import { fetchXProfile } from "@/lib/integrations/x";
import { randomToken } from "@/lib/crypto";
import { createHash } from "node:crypto";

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
  /** Proof Key for Code Exchange (RFC 7636, S256): the sign-in carries a code_challenge, the code exchange its code_verifier. */
  pkce?: boolean;
  /** Confidential client that authenticates to the token endpoint with HTTP Basic (client ID and secret), not in the body. */
  basicAuth?: boolean;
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
    case "x":
      // OAuth 2.0 Authorization Code with PKCE, as a confidential client ("Web App" in the X developer portal).
      return {
        authorizeUrl: "https://x.com/i/oauth2/authorize",
        tokenUrl: "https://api.x.com/2/oauth2/token",
        clientId: env.X_CLIENT_ID,
        clientSecret: env.X_CLIENT_SECRET,
        scopeSeparator: " ",
        pkce: true,
        basicAuth: true,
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

/** Whether the platform's sign-in uses PKCE, so the start route must make (and remember) a code verifier. */
export function usesPkce(platform: PlatformId): boolean {
  return !!providerFor(platform)?.pkce;
}

/** A PKCE code verifier: 64 characters from the unreserved set (RFC 7636 allows 43–128). */
export const newCodeVerifier = () => randomToken(48);

/** The S256 code challenge for a verifier: base64url(SHA-256(verifier)). */
export const codeChallenge = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

/** codeVerifier: required for PKCE providers (see usesPkce), ignored by the others. */
export function buildAuthorizeUrl(platform: PlatformId, state: string, codeVerifier?: string): string {
  const p = providerFor(platform);
  if (!p?.clientId) throw new Error("Integration not configured");
  if (p.pkce && !codeVerifier) throw new Error("PKCE code verifier missing");
  const url = new URL(p.authorizeUrl);
  url.searchParams.set("client_id", p.clientId);
  url.searchParams.set("redirect_uri", redirectUri(platform));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("state", state);
  if (!p.configured) url.searchParams.set("scope", scopesFor(platform).join(p.scopeSeparator));
  for (const [k, v] of Object.entries(p.extraAuthParams ?? {})) url.searchParams.set(k, v);
  if (p.pkce && codeVerifier) {
    url.searchParams.set("code_challenge", codeChallenge(codeVerifier));
    url.searchParams.set("code_challenge_method", "S256");
  }
  return url.toString();
}

/** A token endpoint request: client credentials in the body, or as HTTP Basic for providers that want that. */
function tokenRequest(p: ProviderConfig & { clientId: string; clientSecret: string }, params: Record<string, string>): RequestInit {
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
  const body = new URLSearchParams(params);
  if (p.basicAuth) headers.Authorization = `Basic ${Buffer.from(`${encodeURIComponent(p.clientId)}:${encodeURIComponent(p.clientSecret)}`).toString("base64")}`;
  else {
    body.set("client_id", p.clientId);
    body.set("client_secret", p.clientSecret);
  }
  return { method: "POST", headers, body };
}

const hasCredentials = (p: ProviderConfig | null): p is ProviderConfig & { clientId: string; clientSecret: string } => !!p?.clientId && !!p.clientSecret;

export type TokenSet = { accessToken: string; refreshToken?: string; expiresAt?: Date; scopes: string[] };

/** codeVerifier: the PKCE verifier saved when the sign-in started (required for PKCE providers). */
export async function exchangeCode(platform: PlatformId, code: string, codeVerifier?: string): Promise<TokenSet> {
  const p = providerFor(platform);
  if (!hasCredentials(p)) throw new Error("Integration not configured");
  if (platform === "instagram") return exchangeInstagramCode({ code, redirectUri: redirectUri(platform), clientId: p.clientId, clientSecret: p.clientSecret, fallbackScopes: scopesFor(platform) });
  if (platform === "facebook") return exchangeFacebookCode({ code, redirectUri: redirectUri(platform), clientId: p.clientId, clientSecret: p.clientSecret, fallbackScopes: scopesFor(platform) });
  if (p.pkce && !codeVerifier) throw new Error("PKCE code verifier missing");
  const params: Record<string, string> = { grant_type: "authorization_code", code, redirect_uri: redirectUri(platform) };
  if (p.pkce && codeVerifier) params.code_verifier = codeVerifier;
  const res = await fetch(p.tokenUrl, tokenRequest(p, params));
  if (!res.ok) throw new Error(`Token exchange failed (${res.status})`);
  const json = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string };
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: json.expires_in ? new Date(Date.now() + json.expires_in * 1000) : undefined,
    scopes: json.scope ? json.scope.split(/[ ,]+/) : scopesFor(platform),
  };
}

/**
 * Exchanges a refresh token for a new access token. Some providers (X) rotate refresh tokens: the old one
 * stops working once used, so the caller must store the refresh token returned here.
 */
export async function refreshToken(platform: PlatformId, refresh: string): Promise<TokenSet> {
  const p = providerFor(platform);
  if (!hasCredentials(p)) throw new Error("Integration not configured");
  const res = await fetch(p.tokenUrl, tokenRequest(p, { grant_type: "refresh_token", refresh_token: refresh }));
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
  if (platform === "x") return fetchXProfile(accessToken);
  throw new Error("Unsupported platform");
}
