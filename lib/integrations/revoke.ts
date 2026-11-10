import "server-only";
import type { SocialAccount } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { decryptSecret } from "@/lib/crypto";

export type RevokeResult = "revoked" | "shared" | "skipped" | "failed";

/**
 * Asks the platform to withdraw RF Media's access when an account is disconnected, so access ends on
 * the platform's side too, not only in our database. Best-effort: a failure never blocks the
 * disconnect (the stored tokens are deleted either way) and is logged.
 *
 * One Meta sign-in can cover several Instagram accounts with the same token, so the token is kept
 * while another connected account in the workspace still uses it ("shared").
 */
export async function revokeAccountAccess(account: SocialAccount, fetchImpl: typeof fetch = fetch): Promise<RevokeResult> {
  if (account.isDemo || !account.encryptedAccessToken) return "skipped";
  let token: string;
  try {
    token = decryptSecret(account.encryptedAccessToken);
  } catch {
    return "skipped";
  }

  if (account.platform === "instagram" || account.platform === "facebook") {
    const siblings = await db.socialAccount.findMany({
      where: { workspaceId: account.workspaceId, platform: account.platform, id: { not: account.id }, encryptedAccessToken: { not: null } },
      select: { encryptedAccessToken: true },
    });
    const stillUsed = siblings.some((s) => {
      try {
        return decryptSecret(s.encryptedAccessToken!) === token;
      } catch {
        return false;
      }
    });
    if (stillUsed) return "shared";
  }

  const request = revokeRequest(account.platform, token);
  if (!request) return "skipped";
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

function form(values: Record<string, string>): RequestInit {
  return { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(values).toString() };
}

/** Each platform's documented way to withdraw an app's access with the token itself. */
export function revokeRequest(platform: string, token: string): { url: string; init: RequestInit } | null {
  switch (platform) {
    case "instagram":
    case "facebook": {
      const url = new URL(`https://graph.facebook.com/${env.INSTAGRAM_API_VERSION}/me/permissions`);
      url.searchParams.set("access_token", token);
      return { url: url.toString(), init: { method: "DELETE" } };
    }
    case "linkedin":
      if (!env.LINKEDIN_CLIENT_ID || !env.LINKEDIN_CLIENT_SECRET) return null;
      return { url: "https://www.linkedin.com/oauth/v2/revoke", init: form({ client_id: env.LINKEDIN_CLIENT_ID, client_secret: env.LINKEDIN_CLIENT_SECRET, token }) };
    case "youtube":
      return { url: "https://oauth2.googleapis.com/revoke", init: form({ token }) };
    default:
      return null;
  }
}
