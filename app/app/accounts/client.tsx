"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, FlaskConical, MoreHorizontal, RefreshCw, Unplug, KeyRound, Globe, Trash2 } from "lucide-react";
import { Button, buttonClass } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/dialog";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Field, Input } from "@/components/ui/input";
import { PlatformIcon } from "@/components/domain";
import { useAction } from "@/components/use-action";
import { connectDemoAccount, disconnectAccount, syncAccount, updateAccountTimezone } from "./actions";

type PlatformInfo = { id: string; name: string; analyticsNotes: string; publishingNotes: string; docsUrl: string; scopes: { scope: string; reason: string }[] };

export function ConnectPlatform({
  platform,
  oauthConfigured,
  publishingVerified,
  reason,
  demoAllowed,
}: {
  platform: PlatformInfo;
  oauthConfigured: boolean;
  publishingVerified: boolean;
  reason: string | null;
  demoAllowed: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const demo = useAction(connectDemoAccount, { onSuccess: () => router.refresh() });
  return (
    <Card className="flex flex-col p-4">
      <div className="flex items-start gap-3">
        <PlatformIcon platform={platform.id} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{platform.name}</p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {oauthConfigured ? <Badge tone="success">Available</Badge> : <Badge tone="neutral">Not configured</Badge>}
            {oauthConfigured && <Badge tone={publishingVerified ? "primary" : "neutral"}>{publishingVerified ? "Direct publishing" : "Reminder publishing"}</Badge>}
          </div>
        </div>
      </div>
      <p className="mt-3 flex-1 text-xs leading-relaxed text-muted">{reason ?? platform.analyticsNotes}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Dialog open={open} onOpenChange={setOpen}>
          <Button size="sm" variant={oauthConfigured ? "primary" : "secondary"} disabled={!oauthConfigured} onClick={() => setOpen(true)}>
            <KeyRound /> Connect
          </Button>
          <DialogContent
            title={`Connect ${platform.name}`}
            description="You'll be sent to the platform to sign in and approve access. We request only what's listed here."
            footer={
              <>
                <Button variant="secondary" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <a href={`/api/oauth/${platform.id}/start`} className={buttonClass("primary")}>
                  Continue to {platform.name}
                </a>
              </>
            }
          >
            <ul className="space-y-2.5">
              {platform.scopes.map((s) => (
                <li key={s.scope} className="rounded-lg border border-border bg-subtle px-3 py-2">
                  <p className="text-sm text-fg">{s.reason}</p>
                  <p className="mt-0.5 font-mono text-[11px] text-muted">{s.scope}</p>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-xs text-muted">{platform.publishingNotes}</p>
            <a href={platform.docsUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
              Platform documentation <ExternalLink className="size-3" />
            </a>
          </DialogContent>
        </Dialog>
        {demoAllowed && (
          <Button size="sm" variant="ghost" loading={demo.pending} onClick={() => demo.run({ platform: platform.id as never })}>
            <FlaskConical /> Use demo account
          </Button>
        )}
      </div>
    </Card>
  );
}

export function AccountActions({
  account,
  scopes,
}: {
  account: { id: string; platform: string; name: string; status: string; isDemo: boolean; timezone: string };
  scopes: string[];
}) {
  const router = useRouter();
  const refresh = () => router.refresh();
  const sync = useAction(syncAccount, { onSuccess: refresh });
  const disconnect = useAction(disconnectAccount, { onSuccess: refresh });
  const tz = useAction(updateAccountTimezone, { onSuccess: refresh });
  const [tzOpen, setTzOpen] = React.useState(false);
  const [scopesOpen, setScopesOpen] = React.useState(false);
  const needsReconnect = ["expired", "revoked", "error", "disconnected"].includes(account.status) && !account.isDemo;

  return (
    <div className="flex items-center gap-2 sm:shrink-0">
      {needsReconnect ? (
        <a href={`/api/oauth/${account.platform}/start`} className={buttonClass("primary", "sm")}>
          <KeyRound /> Reconnect
        </a>
      ) : (
        <Button size="sm" variant="secondary" loading={sync.pending} onClick={() => sync.run({ id: account.id })}>
          <RefreshCw /> Sync now
        </Button>
      )}
      <Menu>
        <MenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label={`More actions for ${account.name}`}>
            <MoreHorizontal />
          </Button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem onSelect={() => setScopesOpen(true)}>
            <KeyRound /> View permissions
          </MenuItem>
          <MenuItem onSelect={() => setTzOpen(true)}>
            <Globe /> Change timezone
          </MenuItem>
          <MenuSeparator />
          {account.status !== "disconnected" && !account.isDemo && (
            <ConfirmDialog
              trigger={
                <button className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-danger hover:bg-danger-soft">
                  <Unplug className="size-4" /> Disconnect
                </button>
              }
              title={`Disconnect ${account.name}?`}
              description="Stored access tokens are deleted immediately. Historical analytics stay available; scheduled posts for this account are moved back to Approved."
              confirmLabel="Disconnect"
              onConfirm={() => disconnect.run({ id: account.id, purge: false })}
            />
          )}
          <ConfirmDialog
            trigger={
              <button className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-danger hover:bg-danger-soft">
                <Trash2 className="size-4" /> Remove and delete data
              </button>
            }
            title={`Remove ${account.name} and its data?`}
            description="This deletes the account connection, tokens, imported posts, metrics and audits for this account. Your drafts are kept. This can't be undone."
            confirmLabel="Delete permanently"
            onConfirm={() => disconnect.run({ id: account.id, purge: true })}
          />
        </MenuContent>
      </Menu>

      <Dialog open={scopesOpen} onOpenChange={setScopesOpen}>
        <DialogContent title="Granted permissions" description="What this account authorised. Revoke access any time by disconnecting here or in the platform's settings.">
          {scopes.length ? (
            <ul className="flex flex-wrap gap-1.5">
              {scopes.map((s) => (
                <li key={s} className="rounded-md bg-subtle px-2 py-1 font-mono text-xs text-fg-2 ring-1 ring-border">
                  {s}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No permissions are currently stored.</p>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={tzOpen} onOpenChange={setTzOpen}>
        <DialogContent title="Account timezone" description="Used to schedule posts and analyse best times for this account.">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const r = await tz.run({ id: account.id, timezone: String(new FormData(e.currentTarget).get("tz")) });
              if (r?.ok) setTzOpen(false);
            }}
            className="space-y-4"
          >
            <Field label="IANA timezone" htmlFor="tz" hint="For example Asia/Kolkata, Asia/Dubai, Europe/London.">
              <Input id="tz" name="tz" defaultValue={account.timezone} required />
            </Field>
            <div className="flex justify-end">
              <Button type="submit" loading={tz.pending}>
                Save
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
