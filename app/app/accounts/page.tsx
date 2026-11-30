import { AlertTriangle, CheckCircle2, CircleDashed, CircleMinus, FlaskConical, Globe, Plug, ShieldCheck } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { integrationStatus, requestedScopes } from "@/lib/integrations/oauth";
import { platformList, getPlatform } from "@/lib/platforms";
import { getEntitlements } from "@/lib/billing/entitlements";
import { stringList } from "@/lib/json";
import { PageHeader, EmptyState, Notice } from "@/components/ui/misc";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { relativeTime } from "@/lib/utils";
import { timeZoneLabel, zoneCity } from "@/lib/time";
import { AccountActions, ConnectPlatform } from "./client";
import { AccountAvatar } from "@/components/account-avatar";
import { accountCapabilities, tokenWarning, type CapabilityLevel } from "@/lib/account-capabilities";
import { uploadsEnabled } from "@/lib/media";
import type { PlatformId } from "@/lib/platforms";

export const metadata = { title: "Connected accounts" };

const ERRORS: Record<string, string> = {
  state: "The connection request expired or didn't match. Please try again.",
  denied: "Permission was not granted on the platform, so nothing was connected.",
  forbidden: "You don't have permission to connect accounts in this workspace.",
  not_configured: "That integration isn't configured in this environment yet.",
  exchange: "The platform didn't complete the connection. Please try again.",
  no_accounts: "No eligible accounts were found. Instagram needs a professional (Business or Creator) account, and Facebook a Page you manage.",
  unsupported: "That platform isn't supported.",
};

const ACCOUNT_TYPES: Record<string, string> = { member: "Personal profile", organization: "Company Page", page: "Page", business: "Business account", channel: "Channel" };

const STATUS: Record<string, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  connected: { label: "Connected", tone: "success" },
  expired: { label: "Access expired", tone: "warning" },
  revoked: { label: "Access revoked", tone: "danger" },
  error: { label: "Error", tone: "danger" },
  disconnected: { label: "Disconnected", tone: "neutral" },
};

export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ error?: string; connected?: string; skipped?: string; no_post?: string; kept?: string }> }) {
  const ctx = await requireWorkspace();
  const sp = await searchParams;
  // What the sign-in's return reported, as counts: accounts connected, left out by the plan's limit,
  // Facebook Pages not connected because the person can't post to them, and such Pages left as they were.
  const count = (v: string | undefined) => (v && /^\d{1,4}$/.test(v) ? Number(v) : 0);
  const [connected, skipped, noPost, kept] = [count(sp.connected), count(sp.skipped), count(sp.no_post), count(sp.kept)];
  const [accounts, ent] = await Promise.all([
    db.socialAccount.findMany({ where: { workspaceId: ctx.workspace.id }, orderBy: [{ connectionStatus: "asc" }, { createdAt: "asc" }] }),
    getEntitlements(ctx.workspace.id),
  ]);
  const active = accounts.filter((a) => a.connectionStatus !== "disconnected");
  const canManage = ctx.can("accounts.manage");

  return (
    <>
      <PageHeader
        title="Connected accounts"
        description="Connect accounts through each platform's official sign-in. We store access tokens encrypted, never passwords, and you can disconnect at any time."
        eyebrow={
          <Badge tone="neutral">
            {active.length} of {ent.plan.limits.accounts} accounts used
          </Badge>
        }
      />

      {sp.error && (
        <Notice tone="danger" icon={AlertTriangle} role="alert">
          {ERRORS[sp.error] ?? "Something went wrong connecting the account."}
        </Notice>
      )}
      {sp.connected && connected > 0 && (
        <Notice tone="success" icon={CheckCircle2} role="status" title={`Connected ${connected} account${connected === 1 ? "" : "s"}.`}>
          Your first sync is queued.
          {skipped > 0 && ` ${skipped} more couldn't be added because of your plan's account limit.`}
        </Notice>
      )}
      {sp.connected && connected === 0 && skipped > 0 && (
        <Notice tone="warning" icon={AlertTriangle} role="alert" title="Nothing was connected.">
          {skipped} account{skipped === 1 ? "" : "s"} couldn't be added because of your plan's account limit.
        </Notice>
      )}
      {noPost > 0 && (
        <Notice tone="warning" icon={AlertTriangle} role="alert" title={`Not connected: ${noPost} Facebook Page${noPost === 1 ? "" : "s"} you can't post to.`}>
          You need the “Create content” permission on {noPost === 1 ? "that Page" : "those Pages"} for RF Media to publish there. Ask someone with full control of the Page to give you that
          access in the Page's settings on Facebook, then connect again.
        </Notice>
      )}
      {kept > 0 && (
        <Notice tone="warning" icon={AlertTriangle} role="alert" title={`Not reconnected: ${kept} Facebook Page${kept === 1 ? "" : "s"} you can't post to.`}>
          Your Facebook login doesn't have the “Create content” permission on {kept === 1 ? "a Page that's" : "Pages that are"} already connected, so the earlier connection was left as it
          was. {kept === 1 ? "It's" : "They're"} marked in the list below. If posts to {kept === 1 ? "it" : "them"} fail, ask someone with full control of the Page to reconnect.
        </Notice>
      )}

      <Card className="mb-6">
        <CardHeader
          title="Connected accounts"
          description={canManage ? "Status, permissions and sync for each account." : "Status, permissions and sync for each account. Only owners and admins can connect, sync or disconnect accounts."}
        />
        {accounts.length === 0 ? (
          <EmptyState
            icon={Plug}
            title="No accounts connected yet"
            description={canManage ? "Connect an account below to import analytics, run an audit and schedule posts." : "Ask an owner or admin to connect an account."}
            className="border-t border-border"
          />
        ) : (
          <ul className="divide-y divide-border border-t border-border">
            {accounts.map((a) => {
              const meta = getPlatform(a.platform);
              const status = STATUS[a.connectionStatus] ?? STATUS.error!;
              const scopes = stringList(a.grantedScopes);
              const capInput = { platform: a.platform, accountType: a.accountType, isDemo: a.isDemo, connectionStatus: a.connectionStatus, grantedScopes: scopes, tokenExpiresAt: a.tokenExpiresAt, hasRefreshToken: !!a.encryptedRefreshToken };
              const caps = a.connectionStatus === "disconnected" ? [] : accountCapabilities(capInput, { publishingVerified: integrationStatus(a.platform as PlatformId).publishingVerified, uploadsEnabled });
              const expiry = tokenWarning(capInput);
              return (
                <li key={a.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <AccountAvatar platform={a.platform} imageUrl={a.profileImageUrl} name={a.displayName} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-medium text-fg">{a.displayName}</p>
                        <Badge tone={status.tone} dot>
                          {status.label}
                        </Badge>
                        {/* An account with its own zone stands out, since its posts follow that zone instead of the workspace's. */}
                        {a.timezone && (
                          <span title={`Own time zone, ${timeZoneLabel(a.timezone)}: this account's posts are scheduled in it, whatever the workspace's zone.`}>
                            <Badge tone="info">
                              <Globe className="size-3" aria-hidden />
                              <span className="sr-only">Own time zone: </span>
                              {zoneCity(a.timezone)} time
                            </Badge>
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted">
                        {meta.name} · {a.username} · {ACCOUNT_TYPES[a.accountType] ?? a.accountType}
                        {!a.timezone && ` · Time zone: follows workspace (${ctx.workspace.timezone})`}
                      </p>
                      <p className="mt-0.5 text-xs text-muted">
                        Last sync {relativeTime(a.lastSyncAt)}
                        {scopes.length > 0 && ` · ${scopes.length} permission${scopes.length === 1 ? "" : "s"} granted`}
                      </p>
                      {a.lastError && a.connectionStatus !== "disconnected" && (
                        <p className={`mt-1 text-xs ${a.connectionStatus === "connected" ? "text-muted" : "text-warning"}`}>{a.lastError}</p>
                      )}
                      {expiry && (
                        <p className="mt-1 flex items-center gap-1.5 text-xs text-warning">
                          <AlertTriangle className="size-3.5" /> {expiry}
                        </p>
                      )}
                      {caps.length > 0 && (
                        <ul className="mt-2.5 grid gap-1.5 sm:grid-cols-3" aria-label={`What works with ${a.displayName}`}>
                          {caps.map((c) => (
                            <li key={c.key} className="rounded-2xl border border-border px-2.5 py-2">
                              <p className="flex items-center gap-1.5 text-xs font-medium text-fg">
                                <LevelIcon level={c.level} /> {c.label}: {c.summary}
                              </p>
                              <p className="mt-0.5 text-[11px] leading-snug text-muted">{c.reason}</p>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                  {canManage && (
                    <AccountActions
                      account={{ id: a.id, platform: a.platform, name: a.displayName, status: a.connectionStatus, isDemo: a.isDemo, timezone: a.timezone }}
                      workspaceTimeZone={ctx.workspace.timezone}
                      scopes={scopes}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {canManage && (
        <section>
          <div className="mb-3 flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-[15px] font-semibold">Add an account</h2>
            <p className="flex items-center gap-1.5 text-xs text-muted">
              <ShieldCheck className="size-3.5" /> Official APIs only · least-privilege permissions
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {platformList.map((p) => {
              const status = integrationStatus(p.id);
              return (
                <ConnectPlatform
                  key={p.id}
                  platform={{ id: p.id, name: p.name, analyticsNotes: p.analyticsNotes, publishingNotes: p.publishingNotes, docsUrl: p.docsUrl, scopes: requestedScopes(p.id) }}
                  oauthConfigured={status.oauthConfigured}
                  publishingVerified={status.publishingVerified}
                  reason={status.reason}
                  planned={p.oauthProvider === null || !!status.planned}
                />
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}

function LevelIcon({ level }: { level: CapabilityLevel }) {
  if (level === "yes") return <CheckCircle2 className="size-3.5 text-success" aria-hidden />;
  if (level === "partial") return <CheckCircle2 className="size-3.5 text-info" aria-hidden />;
  if (level === "simulated") return <FlaskConical className="size-3.5 text-warning" aria-hidden />;
  return level === "no" ? <CircleMinus className="size-3.5 text-faint" aria-hidden /> : <CircleDashed className="size-3.5 text-faint" aria-hidden />;
}
