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
    let slots = ent.plan.limits.accounts - existing.length;
    let skipped = 0;
    const allowed = profiles.filter((p) => {
      if (existing.some((e) => e.platform === platform && e.platformAccountId === p.platformAccountId)) return true;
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
    return back(`connected=${allowed.length}${skipped ? `&skipped=${skipped}` : ""}`);
  } catch (err) {
    console.error("[oauth] callback failed", platform, (err as Error).message);
    return back("error=exchange");
  }
}
