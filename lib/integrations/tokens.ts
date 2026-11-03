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
        // fall through to expiry handling
      }
    }
    await markExpired(account, `Access to ${name} expired. Reconnect to keep publishing and syncing.`);
    throw new TokenError(`Access to ${name} expired. Reconnect the account.`);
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
