import { safeProfileImage } from "@/lib/profile-image";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { getWorkspaceContext } from "@/lib/workspace";
import { exchangeCode, fetchProfile } from "@/lib/integrations/oauth";
import { encryptSecret, safeEqual } from "@/lib/crypto";
import { platformSchema } from "@/lib/validation";
import { logAudit } from "@/lib/activity";
import { enqueue } from "@/lib/jobs/queue";
import { env } from "@/lib/env";
import { getEntitlements } from "@/lib/billing/entitlements";

/** Shown on a connected Page after a reconnect by someone who can't post to it; the next sync replaces it. */
const RECONNECT_REFUSED =
  "The last reconnect didn't change this Page: the Facebook login used doesn't have the “Create content” permission on it, so the earlier connection was kept. If posts fail, ask someone with full control of the Page to reconnect it.";

export async function GET(req: Request, { params }: { params: Promise<{ platform: string }> }) {
  const { platform: raw } = await params;
  const url = new URL(req.url);
  const back = (q: string) => NextResponse.redirect(new URL(`/app/accounts?${q}`, env.APP_URL));
  const jar = await cookies();
  const stored = jar.get("rf_oauth")?.value;
  jar.delete({ name: "rf_oauth", path: "/api/oauth" });

  const parsed = platformSchema.safeParse(raw);
  if (!parsed.success || !stored) return back("error=state");
  const platform = parsed.data;
  const saved = JSON.parse(stored) as { state: string; platform: string; workspaceId: string };
  const state = url.searchParams.get("state") ?? "";
  if (saved.platform !== platform || !safeEqual(saved.state, state)) return back("error=state");
  if (url.searchParams.get("error")) return back("error=denied");

  const ctx = await getWorkspaceContext();
  if (!ctx || ctx.workspace.id !== saved.workspaceId || !ctx.can("accounts.manage")) return back("error=forbidden");
  const code = url.searchParams.get("code");
  if (!code) return back("error=denied");

  try {
    const tokens = await exchangeCode(platform, code);
    const profiles = await fetchProfile(platform, tokens.accessToken, tokens.scopes);
    if (!profiles.length) return back("error=no_accounts");
    // Respect the plan's account limit: reconnecting existing accounts is always allowed.
    const ent = await getEntitlements(ctx.workspace.id);
    const existing = await db.socialAccount.findMany({ where: { workspaceId: ctx.workspace.id, connectionStatus: { not: "disconnected" } }, select: { platform: true, platformAccountId: true } });
    const isExisting = (p: { platformAccountId: string }) => existing.some((e) => e.platform === platform && e.platformAccountId === p.platformAccountId);
    // Accounts this sign-in can't post to (a Facebook Page without the "Create content" task) aren't
    // connected: every post would fail when it's due. One that's already connected is left exactly as it
    // is: its stored access may be a colleague's, which still works, and this sign-in's would replace it
    // with one that can't post. A note on the account says a reconnect was turned away.
    const blocked = profiles.filter((p) => p.cannotPublish);
    const kept = blocked.filter(isExisting);
    for (const p of kept) {
      const where = { workspaceId_platform_platformAccountId: { workspaceId: ctx.workspace.id, platform, platformAccountId: p.platformAccountId } };
      const account = await db.socialAccount.update({ where, data: { lastError: RECONNECT_REFUSED } });
      await logAudit(ctx.workspace.id, ctx.user.id, "social_account.reconnect_refused", "social_account", account.id, { platform, reason: "no_create_content_task" });
    }
    const notConnected = blocked.length - kept.length;
    let slots = ent.plan.limits.accounts - existing.length;
    let skipped = 0;
    const allowed = profiles.filter((p) => {
      if (p.cannotPublish) return false;
      if (isExisting(p)) return true;
      if (slots > 0) return slots-- > 0;
      skipped++;
      return false;
    });
    for (const p of allowed) {
      const data = {
        username: p.username,
        displayName: p.displayName,
        profileImageUrl: safeProfileImage(p.imageUrl, platform),
        accountType: p.accountType,
        connectionStatus: "connected",
        isDemo: false,
        grantedScopes: JSON.stringify(tokens.scopes),
        encryptedAccessToken: encryptSecret(tokens.accessToken),
        encryptedRefreshToken: tokens.refreshToken ? encryptSecret(tokens.refreshToken) : null,
        tokenExpiresAt: tokens.expiresAt ?? null,
        lastError: null,
      };
      // A new account gets no time zone of its own (null), so it follows the workspace's zone, including
      // after the workspace's zone changes; a copy made now would go stale. Reconnecting keeps a zone
      // someone set on the account.
      const account = await db.socialAccount.upsert({
        where: { workspaceId_platform_platformAccountId: { workspaceId: ctx.workspace.id, platform, platformAccountId: p.platformAccountId } },
        create: { ...data, workspaceId: ctx.workspace.id, platform, platformAccountId: p.platformAccountId },
        update: data,
      });
      await logAudit(ctx.workspace.id, ctx.user.id, "social_account.connected", "social_account", account.id, { platform, scopes: tokens.scopes });
      await enqueue("sync_account", `sync:${account.id}:${Date.now()}`, { socialAccountId: account.id }, { workspaceId: ctx.workspace.id });
    }
    // Counts only: names stay out of the address.
    return back(`connected=${allowed.length}${skipped ? `&skipped=${skipped}` : ""}${notConnected ? `&no_post=${notConnected}` : ""}${kept.length ? `&kept=${kept.length}` : ""}`);
  } catch (err) {
    console.error("[oauth] callback failed", platform, (err as Error).message);
    return back("error=exchange");
  }
}
