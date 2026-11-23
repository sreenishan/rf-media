"use client";

import * as React from "react";
import { ExternalLink, MoreHorizontal, RefreshCw, Unplug, KeyRound, Globe, Trash2 } from "lucide-react";
import { Button, buttonClass } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/dialog";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Field } from "@/components/ui/input";
import { PlatformIcon } from "@/components/domain";
import { useAction } from "@/components/use-action";
import { LocalTimePreview, TimeZoneSelect } from "@/components/time-zone-select";
import { disconnectAccount, syncAccount, updateAccountTimezone } from "./actions";

type PlatformInfo = { id: string; name: string; analyticsNotes: string; publishingNotes: string; docsUrl: string; scopes: { scope: string; reason: string }[] };

export function ConnectPlatform({
  platform,
  oauthConfigured,
  publishingVerified,
  reason,
  planned = false,
}: {
  platform: PlatformInfo;
  oauthConfigured: boolean;
  publishingVerified: boolean;
  reason: string | null;
  /** No official integration exists yet (awaiting platform app review), so there is nothing to configure. */
  planned?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  // Planned platforms have no Connect button at all; the badge and reason explain why.
  const showConnect = oauthConfigured || !planned;
  const connectVariant = oauthConfigured ? "primary" : "secondary";
  return (
    <Card className="flex flex-col p-4">
      <div className="flex items-start gap-3">
        <PlatformIcon platform={platform.id} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{platform.name}</p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {oauthConfigured ? <Badge tone="success">Available</Badge> : planned ? <Badge tone="neutral">Planned</Badge> : <Badge tone="neutral">Not configured</Badge>}
            {oauthConfigured && <Badge tone={publishingVerified ? "primary" : "neutral"}>{publishingVerified ? "Direct publishing" : "Reminder publishing"}</Badge>}
          </div>
        </div>
      </div>
      <p className="mt-3 flex-1 text-xs leading-relaxed text-muted">{reason ?? platform.analyticsNotes}</p>
      {showConnect && (
        <div className="mt-4 flex flex-wrap gap-2">
          {showConnect && (
            <Dialog open={open} onOpenChange={setOpen}>
              <Button size="sm" variant={connectVariant} disabled={!oauthConfigured} onClick={() => setOpen(true)}>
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
                    <li key={s.scope} className="rounded-2xl border border-border bg-subtle px-3 py-2">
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
          )}
        </div>
      )}
    </Card>
  );
}

export function AccountActions({
  account,
  workspaceTimeZone,
  scopes,
}: {
  /** `timezone` is the account's own zone, or null when it follows the workspace's. */
  account: { id: string; platform: string; name: string; status: string; isDemo: boolean; timezone: string | null };
  workspaceTimeZone: string;
  scopes: string[];
}) {
  const sync = useAction(syncAccount);
  const disconnect = useAction(disconnectAccount);
  const tz = useAction(updateAccountTimezone);
  const [tzOpen, setTzOpen] = React.useState(false);
  const [scopesOpen, setScopesOpen] = React.useState(false);
  const [confirm, setConfirm] = React.useState<null | "disconnect" | "purge">(null);
  // The zone picked in the dialog: "" while the account follows the workspace's zone.
  const [tzDraft, setTzDraft] = React.useState(account.timezone ?? "");
  const moreRef = React.useRef<HTMLButtonElement>(null);
  const restoreFocus = (e: Event) => {
    e.preventDefault();
    moreRef.current?.focus();
  };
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
          <Button ref={moreRef} size="icon-sm" variant="ghost" aria-label={`More actions for ${account.name}`}>
            <MoreHorizontal />
          </Button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem onSelect={() => setScopesOpen(true)}>
            <KeyRound /> View permissions
          </MenuItem>
          <MenuItem
            onSelect={() => {
              setTzDraft(account.timezone ?? "");
              setTzOpen(true);
            }}
          >
            <Globe /> Change time zone
          </MenuItem>
          <MenuSeparator />
          {account.status !== "disconnected" && !account.isDemo && (
            <MenuItem destructive onSelect={() => setConfirm("disconnect")}>
              <Unplug /> Disconnect
            </MenuItem>
          )}
          <MenuItem destructive onSelect={() => setConfirm("purge")}>
            <Trash2 /> Remove and delete data
          </MenuItem>
        </MenuContent>
      </Menu>

      {/* Rendered outside the menu so both actions are real menu items, reachable with the arrow keys. */}
      <ConfirmDialog
        open={confirm === "disconnect"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Disconnect ${account.name}?`}
        description="Stored access tokens are deleted immediately. Historical analytics stay available; scheduled posts for this account are moved back to Approved."
        confirmLabel="Disconnect"
        onConfirm={() => disconnect.run({ id: account.id, purge: false })}
        onCloseAutoFocus={restoreFocus}
      />
      <ConfirmDialog
        open={confirm === "purge"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Remove ${account.name} and its data?`}
        description="This deletes the account connection, tokens, imported posts, metrics and audits for this account. Your drafts are kept. This can't be undone."
        confirmLabel="Delete permanently"
        onConfirm={() => disconnect.run({ id: account.id, purge: true })}
        onCloseAutoFocus={restoreFocus}
      />

      <Dialog open={scopesOpen} onOpenChange={setScopesOpen}>
        <DialogContent title="Granted permissions" description="What this account authorised. Disconnecting here deletes RF Media's stored access. To withdraw it on the platform too, remove RF Media in the platform's settings.">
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
        <DialogContent
          title="Account time zone"
          description="This account's posts are scheduled in the workspace's time zone unless you choose another here. Choose one only when this account's audience is somewhere else, such as a UK page run from India."
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const r = await tz.run({ id: account.id, timezone: tzDraft || null });
              if (r?.ok) setTzOpen(false);
            }}
            className="space-y-4"
          >
            <Field
              label="Time zone"
              htmlFor={`tz-${account.id}`}
              error={tz.fieldErrors.timezone}
              hint="Changing it doesn't move posts that are already scheduled: they go out at the same moment and show in the new zone."
            >
              <TimeZoneSelect
                id={`tz-${account.id}`}
                value={tzDraft}
                onChange={setTzDraft}
                follow={`Same as workspace (${workspaceTimeZone})`}
                aria-describedby={`tz-${account.id}-msg`}
                aria-invalid={tz.fieldErrors.timezone ? true : undefined}
              />
              <LocalTimePreview timezone={tzDraft || workspaceTimeZone} />
              {tzDraft === workspaceTimeZone && (
                <p className="mt-1.5 text-xs text-muted">This is the workspace's zone today. The account keeps it if the workspace's zone changes; choose “Same as workspace” to follow the workspace instead.</p>
              )}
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
