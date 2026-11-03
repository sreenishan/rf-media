import { AlertTriangle, CheckCircle2, Plug, ShieldCheck } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { demoAllowed } from "@/lib/env";
import { integrationStatus } from "@/lib/integrations/oauth";
import { platformList, getPlatform } from "@/lib/platforms";
import { getEntitlements } from "@/lib/billing/entitlements";
import { stringList } from "@/lib/json";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { DemoBadge, PlatformIcon } from "@/components/domain";
import { relativeTime } from "@/lib/utils";
import { AccountActions, ConnectPlatform } from "./client";

export const metadata = { title: "Social accounts" };

const ERRORS: Record<string, string> = {
  state: "The connection request expired or didn't match. Please try again.",
  denied: "Permission was not granted on the platform, so nothing was connected.",
  forbidden: "You don't have permission to connect accounts in this workspace.",
  not_configured: "That integration isn't configured in this environment yet.",
  exchange: "The platform didn't complete the connection. Please try again.",
  no_accounts: "No eligible accounts were found. Instagram requires a professional account linked to a Facebook Page.",
  unsupported: "That platform isn't supported.",
};

const STATUS: Record<string, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  connected: { label: "Connected", tone: "success" },
  expired: { label: "Access expired", tone: "warning" },
  revoked: { label: "Access revoked", tone: "danger" },
  error: { label: "Error", tone: "danger" },
  disconnected: { label: "Disconnected", tone: "neutral" },
};

export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ error?: string; connected?: string }> }) {
  const ctx = await requireWorkspace();
  const sp = await searchParams;
  const [accounts, ent] = await Promise.all([
    db.socialAccount.findMany({ where: { workspaceId: ctx.workspace.id }, orderBy: [{ connectionStatus: "asc" }, { createdAt: "asc" }] }),
    getEntitlements(ctx.workspace.id),
  ]);
  const active = accounts.filter((a) => a.connectionStatus !== "disconnected");
  const canManage = ctx.can("accounts.manage");

  return (
    <>
      <PageHeader
        title="Social accounts"
        description="Connect accounts through each platform's official sign-in. We store access tokens encrypted, never passwords, and you can disconnect at any time."
        eyebrow={
          <Badge tone="neutral">
            {active.length} of {ent.plan.limits.accounts} accounts used
          </Badge>
        }
      />

      {sp.error && (
        <div role="alert" className="mb-5 flex items-start gap-2.5 rounded-lg border border-danger/20 bg-danger-soft px-4 py-3 text-sm text-danger">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          {ERRORS[sp.error] ?? "Something went wrong connecting the account."}
        </div>
      )}
      {sp.connected && (
        <div className="mb-5 flex items-center gap-2.5 rounded-lg border border-success/20 bg-success-soft px-4 py-3 text-sm text-success">
          <CheckCircle2 className="size-4" /> Connected {sp.connected} account{sp.connected === "1" ? "" : "s"}. Your first sync is queued.
        </div>
      )}

      <Card className="mb-6">
        <CardHeader title="Connected accounts" description="Status, permissions and sync for each account." />
        {accounts.length === 0 ? (
          <EmptyState
            icon={Plug}
            title="No accounts connected yet"
            description="Connect an account below to import analytics, run an audit and schedule posts."
            className="border-t border-border"
          />
        ) : (
          <ul className="divide-y divide-border border-t border-border">
            {accounts.map((a) => {
              const meta = getPlatform(a.platform);
              const status = STATUS[a.connectionStatus] ?? STATUS.error!;
              const scopes = stringList(a.grantedScopes);
              return (
                <li key={a.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <PlatformIcon platform={a.platform} size="lg" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-medium text-fg">{a.displayName}</p>
                        <Badge tone={status.tone} dot>
                          {status.label}
                        </Badge>
                        {a.isDemo && <DemoBadge />}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted">
                        {meta.name} · {a.username} · {a.accountType} · Timezone {a.timezone}
                      </p>
                      <p className="mt-0.5 text-xs text-muted">
                        Last sync {relativeTime(a.lastSyncAt)}
                        {scopes.length > 0 && ` · ${scopes.length} permission${scopes.length === 1 ? "" : "s"} granted`}
                      </p>
                      {a.lastError && a.connectionStatus !== "disconnected" && <p className="mt-1 text-xs text-warning">{a.lastError}</p>}
                    </div>
                  </div>
                  {canManage && (
                    <AccountActions
                      account={{ id: a.id, platform: a.platform, name: a.displayName, status: a.connectionStatus, isDemo: a.isDemo, timezone: a.timezone }}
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
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[15px] font-semibold">Add an account</h2>
            <p className="hidden items-center gap-1.5 text-xs text-muted sm:flex">
              <ShieldCheck className="size-3.5" /> Official APIs only · least-privilege permissions
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {platformList.map((p) => {
              const status = integrationStatus(p.id);
              return (
                <ConnectPlatform
                  key={p.id}
                  platform={{ id: p.id, name: p.name, analyticsNotes: p.analyticsNotes, publishingNotes: p.publishingNotes, docsUrl: p.docsUrl, scopes: p.scopes }}
                  oauthConfigured={status.oauthConfigured}
                  publishingVerified={status.publishingVerified}
                  reason={status.reason}
                  demoAllowed={demoAllowed}
                />
              );
            })}
          </div>
          {demoAllowed && (
            <p className="mt-4 text-xs text-muted">
              Development environment: you can connect a demo account to explore the product with sample data. Demo data is always labelled and is never available in production.
            </p>
          )}
        </section>
      )}
    </>
  );
}
