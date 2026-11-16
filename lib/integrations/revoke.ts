import "server-only";
import type { SocialAccount } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { decryptSecret } from "@/lib/crypto";
import { getPlatform } from "@/lib/platforms";

/**
 * What disconnecting did about RF Media's access on the platform's side:
 * - "revoked": the platform withdrew the token.
 * - "shared": the token was kept, because another account from the same sign-in still uses it.
 * - "manual": only the stored tokens were deleted; the person can remove RF Media on the platform (REMOVE_ON_PLATFORM).
 * - "skipped": nothing to withdraw (a demo account, no stored token, or no way to revoke).
 * - "failed": the platform didn't confirm. It's logged, and the disconnect goes ahead.
 */
export type RevokeResult = "revoked" | "shared" | "manual" | "skipped" | "failed";

/**
 * Platforms whose own revoke ends RF Media's whole grant, not just the token it's given, with where the person can
 * remove RF Media themselves:
 * - Meta: DELETE /me/permissions de-authorizes the app for the whole Facebook person (Facebook Pages) or for the
 *   business's system user (Instagram with Unified login), so every token they granted RF Media stops working.
 * - Google: revoking a token removes RF Media from the Google account (YouTube), with every token issued for it.
 * Those tokens can belong to other sign-ins in this workspace or to other workspaces: an agency member who connects
 * several clients' Pages with one Facebook login, or one business connected in two workspaces. RF Media doesn't store
 * whose grant a token belongs to, so it can't tell, and calling the revoke could silently break those connections.
 * Disconnecting deletes the stored tokens only, which ends RF Media's use of them.
 */
const REMOVE_ON_PLATFORM: Partial<Record<string, string>> = {
  instagram:
    "To remove RF Media's access at Meta too, open Settings → Integrations → Connected apps in your business portfolio on business.facebook.com (or Facebook's Settings → Business integrations). That ends it for every account connected through that business, in all workspaces.",
  facebook:
    "To remove RF Media's access on Facebook too, open Facebook's Settings → Business integrations. That ends it for every Page connected with that Facebook login, in all workspaces.",
  youtube:
    "To remove RF Media's access to the Google account too, open myaccount.google.com/permissions. That ends it for every channel connected with that account, in all workspaces.",
};

/**
 * Withdraws RF Media's access on the platform's side when an account is disconnected, where that ends only this
 * connection. Best-effort: a failure never blocks the disconnect (the stored tokens are deleted either way) and is logged.
 *
 * LinkedIn and X qualify: their revoke ends just the token it's given (LinkedIn: POST /oauth/v2/revoke; X: POST
 * /2/oauth2/revoke). A LinkedIn sign-in saves the member and the Company Pages it found with one token, all in the
 * workspace where Connect was clicked, so the token is kept while another account in the workspace still uses it
 * ("shared"). An X sign-in saves one account, so the check never finds another, but it's applied the same way. For X,
 * the refresh token is revoked when there is one: X access tokens last 2 hours, and revoking the refresh token also
 * ends the access tokens issued with it, whereas revoking a spent access token would leave the refresh token working.
 */
export async function revokeAccountAccess(account: SocialAccount, fetchImpl: typeof fetch = fetch): Promise<RevokeResult> {
  if (account.isDemo || !account.encryptedAccessToken) return "skipped";
  if (REMOVE_ON_PLATFORM[account.platform]) return "manual";
  let token: string;
  try {
    token = decryptSecret(account.encryptedAccessToken);
  } catch {
    return "skipped";
  }

  let refresh: string | undefined;
  try {
    refresh = account.encryptedRefreshToken ? decryptSecret(account.encryptedRefreshToken) : undefined;
  } catch {
    refresh = undefined;
  }
  const request = revokeRequest(account.platform, token, refresh);
  if (!request) return "skipped";
  if (await usedByAnotherAccount(account, token)) return "shared";
  try {
    const res = await fetchImpl(request.url, { ...request.init, signal: AbortSignal.timeout(8000) });
    if (res.ok) return "revoked";
    console.warn(`[revoke] ${account.platform} answered ${res.status}`);
    return "failed";
  } catch (err) {
    console.warn(`[revoke] ${account.platform} failed:`, (err as Error).message);
    return "failed";
  }
}

/** Whether another account in the workspace holds the same token, i.e. came from the same sign-in. */
async function usedByAnotherAccount(account: SocialAccount, token: string): Promise<boolean> {
  const siblings = await db.socialAccount.findMany({
    where: { workspaceId: account.workspaceId, platform: account.platform, id: { not: account.id }, encryptedAccessToken: { not: null } },
    select: { encryptedAccessToken: true },
  });
  return siblings.some((s) => {
    try {
      return decryptSecret(s.encryptedAccessToken!) === token;
    } catch {
      return false;
    }
  });
}

function form(values: Record<string, string>): RequestInit {
  return { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(values).toString() };
}

/**
 * The revoke RF Media calls on disconnect: LinkedIn's and X's documented ones, which withdraw just this sign-in's
 * token. X's client is confidential, so it authenticates with HTTP Basic. Meta's and Google's would end the whole
 * grant, so there's none for them (see REMOVE_ON_PLATFORM).
 */
export function revokeRequest(platform: string, token: string, refreshToken?: string): { url: string; init: RequestInit } | null {
  if (platform === "linkedin" && env.LINKEDIN_CLIENT_ID && env.LINKEDIN_CLIENT_SECRET) {
    return { url: "https://www.linkedin.com/oauth/v2/revoke", init: form({ client_id: env.LINKEDIN_CLIENT_ID, client_secret: env.LINKEDIN_CLIENT_SECRET, token }) };
  }
  if (platform === "x" && env.X_CLIENT_ID && env.X_CLIENT_SECRET) {
    const init = form(refreshToken ? { token: refreshToken, token_type_hint: "refresh_token" } : { token, token_type_hint: "access_token" });
    const basic = Buffer.from(`${encodeURIComponent(env.X_CLIENT_ID)}:${encodeURIComponent(env.X_CLIENT_SECRET)}`).toString("base64");
    return { url: "https://api.x.com/2/oauth2/revoke", init: { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Basic ${basic}` } } };
  }
  return null;
}

/** What the disconnect message adds about RF Media's access on the platform, if anything. */
export function platformAccessNote(platform: string, result: RevokeResult): string {
  switch (result) {
    case "manual":
      return REMOVE_ON_PLATFORM[platform] ?? "";
    case "shared":
      return "Access stays granted for the other accounts from the same sign-in until they're disconnected too.";
    case "failed": {
      const name = getPlatform(platform).name;
      return `${name} didn't confirm removing access; you can also remove RF Media in ${name}'s settings.`;
    }
    default:
      return "";
  }
}
