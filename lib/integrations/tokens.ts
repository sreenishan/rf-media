import "server-only";
import type { SocialAccount } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { notify } from "@/lib/activity";
import { getPlatform, type PlatformId } from "@/lib/platforms";
import { refreshToken } from "@/lib/integrations/oauth";
import { lastingPageToken } from "@/lib/integrations/facebook";
import { renewInstagramToken } from "@/lib/integrations/instagram";

export class TokenError extends Error {}

const DAY = 86400_000;
const WARN_BEFORE_MS = 7 * DAY;
/** An expiring Instagram token is renewed once under 50 days are left: every 10 days or so for a 60-day one. */
const RENEW_WITHIN_MS = 50 * DAY;

/**
 * Keeps Meta access from lapsing, so publishing never needs a reconnect where Meta allows that. It runs
 * in each account's sync job (queued when the account is connected, then daily), never when publishing,
 * which has no time to spare. What Meta allows:
 * - Facebook Pages: the person's token lasts about 60 days and nothing renews it without them, but the
 *   Page's own token, asked for with a long-lived one, never expires: it replaces the person's token.
 * - Instagram: the Unified login token never expires unless the configuration was set to 60-day tokens;
 *   those get a new 60-day token once under 50 days are left. A person's token (a configuration that
 *   issues user tokens) can't be renewed: it's kept, with ensureAccessToken's warning a week ahead.
 * Meta refusing the token marks the account expired and tells the owners: only reconnecting helps then.
 * Anything else (Meta unavailable, a rate limit) waits for the next sync, and the warning a week ahead
 * still comes if renewing keeps failing. Token values are never logged.
 * Returns the account as it now is, or null when it was marked expired.
 */
export async function renewAccess(account: SocialAccount, now = Date.now()): Promise<SocialAccount | null> {
  const name = getPlatform(account.platform).name;
  const meta = (account.platform === "facebook" || account.platform === "instagram") && !account.isDemo;
  // Every sync of a Meta account says what happened to its access, so the log shows whether a token
  // can lapse without anyone reading the database.
  const skip = renewalSkip(account, now) ?? (!env.META_APP_ID || !env.META_APP_SECRET ? "META_APP_ID or META_APP_SECRET isn't set" : null);
  if (skip) {
    if (meta) console.info(`[tokens] ${name} access for account ${account.id} left as is: ${skip}`);
    return account;
  }
  const app = { clientId: env.META_APP_ID!, clientSecret: env.META_APP_SECRET! };
  const token = decryptSecret(account.encryptedAccessToken!);
  const result =
    account.platform === "facebook"
      ? await lastingPageToken({ userToken: token, userTokenExpiresAt: account.tokenExpiresAt, pageId: account.platformAccountId, ...app }, now)
      : await renewInstagramToken(token, app, now);
  switch (result.kind) {
    case "renewed": {
      const updated = await db.socialAccount.update({
        where: { id: account.id },
        data: { encryptedAccessToken: encryptSecret(result.accessToken), tokenExpiresAt: result.expiresAt ?? null },
      });
      const what = result.accessToken === token ? "Meta says the token doesn't expire" : "new token stored";
      console.info(`[tokens] ${name} access renewed for account ${account.id} (${what}): ${result.expiresAt ? `expires ${result.expiresAt.toISOString()}` : "never expires"}`);
      return updated;
    }
    case "rejected":
      await markExpired(account, result.message);
      return null;
    case "failed": {
      // Meta's messages don't quote tokens, but the log mustn't hold one even if a message ever did.
      const message = token ? result.message.split(token).join("[token]") : result.message;
      console.warn(`[tokens] couldn't renew ${name} access for account ${account.id}, will retry on the next sync: ${message.slice(0, 300)}`);
      return account;
    }
    case "kept":
      console.info(`[tokens] ${name} access for account ${account.id} kept (expires ${account.tokenExpiresAt!.toISOString()}): ${result.reason}`);
      return account;
  }
}

/**
 * Why a token isn't due for renewing, or null when it is: a Facebook person's token is due at once (it's
 * swapped for the Page's), an Instagram token once under 50 days are left. Tokens that don't expire, and
 * ones that already have (no token is renewed then: ensureAccessToken marks the account), are left alone.
 */
function renewalSkip(a: SocialAccount, now: number): string | null {
  if (a.platform !== "facebook" && a.platform !== "instagram") return "not a Meta account";
  if (a.isDemo || a.connectionStatus !== "connected" || !a.encryptedAccessToken) return "not connected";
  if (!a.tokenExpiresAt) return "the stored token never expires";
  const left = a.tokenExpiresAt.getTime() - now;
  if (left <= 0) return `the token expired ${a.tokenExpiresAt.toISOString()}; only reconnecting helps`;
  if (a.platform === "instagram" && left >= RENEW_WITHIN_MS) return `the token expires ${a.tokenExpiresAt.toISOString()}; it's renewed once under 50 days are left`;
  return null;
}

/**
 * Returns a usable access token, refreshing it when the provider issued a refresh token.
 * When access has expired and can't be refreshed, the account is marked "expired" and the team notified.
 * Meta tokens are renewed before that by renewAccess, from the account's sync.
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

  // No refresh token (LinkedIn's default for self-serve apps, a Meta person's token, or a Meta token whose
  // renewal keeps failing): warn a week ahead, once.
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
