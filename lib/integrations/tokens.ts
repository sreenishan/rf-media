import "server-only";
import type { SocialAccount } from "@prisma/client";
import { db } from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { notify } from "@/lib/activity";
import { getPlatform, type PlatformId } from "@/lib/platforms";
import { refreshToken } from "@/lib/integrations/oauth";

export class TokenError extends Error {}

const WARN_BEFORE_MS = 7 * 86400_000;
/**
 * Platforms whose long-lived access token renews itself. None at the moment: Instagram's Unified login
 * token doesn't expire by default (a 60-day one gets the usual reconnect warning instead).
 */
const SELF_RENEWING = new Set<string>([]);
/** Renew once under 50 days are left: the token is then at least 10 days old (Instagram needs 24 hours). */
const RENEW_WITHIN_MS = 50 * 86400_000;

/**
 * Returns a usable access token, refreshing it when the provider issued a refresh token.
 * When access has expired and can't be refreshed, the account is marked "expired" and the team notified.
 */
export async function ensureAccessToken(account: SocialAccount): Promise<string> {
  if (!account.encryptedAccessToken) throw new TokenError("No access token stored. Reconnect the account.");
  const expiresAt = account.tokenExpiresAt?.getTime() ?? Infinity;
  const now = Date.now();
  const name = getPlatform(account.platform).name;

  if (expiresAt - now < 5 * 60_000) {
    if (account.encryptedRefreshToken) {
      try {
        const t = await refreshToken(account.platform as PlatformId, decryptSecret(account.encryptedRefreshToken));
        await db.socialAccount.update({
          where: { id: account.id },
          data: {
            encryptedAccessToken: encryptSecret(t.accessToken),
            encryptedRefreshToken: t.refreshToken ? encryptSecret(t.refreshToken) : account.encryptedRefreshToken,
            tokenExpiresAt: t.expiresAt ?? null,
            connectionStatus: "connected",
          },
        });
        return t.accessToken;
      } catch {
        // Providers that rotate refresh tokens (X) accept each one once. If another job refreshed this
        // account first, the token we sent is spent but the new one is already stored: use that.
        const fresh = await db.socialAccount.findUnique({ where: { id: account.id } });
        if (
          fresh?.encryptedAccessToken &&
          fresh.encryptedRefreshToken !== account.encryptedRefreshToken &&
          (fresh.tokenExpiresAt?.getTime() ?? Infinity) - Date.now() >= 5 * 60_000
        ) {
          return decryptSecret(fresh.encryptedAccessToken);
        }
        // fall through to expiry handling
      }
    }
    await markExpired(account, `Access to ${name} expired. Reconnect to keep publishing and syncing.`);
    throw new TokenError(`Access to ${name} expired. Reconnect the account.`);
  }

  // Daily syncs pass through here, so a self-renewing token is renewed long before it can lapse.
  if (SELF_RENEWING.has(account.platform) && expiresAt - now < RENEW_WITHIN_MS) {
    try {
      const t = await refreshToken(account.platform as PlatformId, decryptSecret(account.encryptedAccessToken));
      await db.socialAccount.update({
        where: { id: account.id },
        data: { encryptedAccessToken: encryptSecret(t.accessToken), tokenExpiresAt: t.expiresAt ?? account.tokenExpiresAt },
      });
      return t.accessToken;
    } catch (err) {
      // Keep using the current token while it lasts; the warning below covers renewals that keep failing.
      console.warn("[tokens] renewal failed", account.platform, err instanceof Error ? err.message : "unknown error");
    }
  }

  // No refresh token (LinkedIn's default for self-serve apps): warn a week ahead, once.
  if (!account.encryptedRefreshToken && expiresAt - now < WARN_BEFORE_MS) {
    const recent = await db.notification.count({
      where: { workspaceId: account.workspaceId, type: "account_reconnect", body: { contains: account.displayName }, createdAt: { gte: new Date(now - 3 * 86400_000) } },
    });
    if (!recent) {
      await notify(account.workspaceId, { roles: ["owner", "admin"] }, {
        type: "account_reconnect",
        title: `Reconnect ${name} soon`,
        body: `${account.displayName}'s access expires ${new Date(expiresAt).toDateString()}. Reconnecting takes a few seconds and keeps scheduled posts publishing.`,
        link: "/app/accounts",
      });
    }
  }
  return decryptSecret(account.encryptedAccessToken);
}

export async function markExpired(account: SocialAccount, message: string) {
  await db.socialAccount.update({ where: { id: account.id }, data: { connectionStatus: "expired", lastError: message } });
  await notify(account.workspaceId, { roles: ["owner", "admin"] }, {
    type: "account_reconnect",
    title: `Reconnect ${getPlatform(account.platform).name}`,
    body: `${account.displayName}: ${message}`,
    link: "/app/accounts",
  });
}
