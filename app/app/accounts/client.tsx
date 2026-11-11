"use client";

import * as React from "react";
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

const TIMEZONE_SUGGESTIONS = ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "America/New_York", "America/Los_Angeles", "Australia/Sydney"];

/** Display-only "Local time there" line. Computed after mount (no hydration mismatch); shows nothing while the value isn't a valid zone. */
function LocalTimePreview({ timezone }: { timezone: string }) {
  const [now, setNow] = React.useState<Date | null>(null);
  React.useEffect(() => setNow(new Date()), []);
  const zone = timezone.trim();
  if (!now || !zone) return null;
  let time: string;
  try {
    time = new Intl.DateTimeFormat("en-IN", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(now);
  } catch {
    return null;
  }
  return <p className="mt-1.5 text-xs text-muted">Local time there: {time}</p>;
}

export function ConnectPlatform({
  platform,
  oauthConfigured,
  publishingVerified,
  reason,
  demoAllowed,
  planned = false,
}: {
  platform: PlatformInfo;
  oauthConfigured: boolean;
  publishingVerified: boolean;
  reason: string | null;
  demoAllowed: boolean;
  /** No official integration exists yet (awaiting platform app review), so there is nothing to configure. */
  planned?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const demo = useAction(connectDemoAccount);
  // Planned platforms have no Connect button at all; the badge and reason explain why.
  const showConnect = oauthConfigured || !planned;
  // When Connect is unavailable, the demo account is the only working action, so it gets the stronger style.
  const connectVariant = oauthConfigured ? "primary" : demoAllowed ? "ghost" : "secondary";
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
      {(showConnect || demoAllowed) && (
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
          )}
          {demoAllowed && (
            <Button size="sm" variant={oauthConfigured ? "ghost" : "secondary"} loading={demo.pending} onClick={() => demo.run({ platform: platform.id as never })}>
              <FlaskConical /> Use demo account
            </Button>
          )}
        </div>
      )}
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
  const sync = useAction(syncAccount);
  const disconnect = useAction(disconnectAccount);
  const tz = useAction(updateAccountTimezone);
  const [tzOpen, setTzOpen] = React.useState(false);
  const [scopesOpen, setScopesOpen] = React.useState(false);
  const [confirm, setConfirm] = React.useState<null | "disconnect" | "purge">(null);
  // Display-only mirror of the uncontrolled timezone input, used for the local-time preview.
  const [tzDraft, setTzDraft] = React.useState(account.timezone);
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
              setTzDraft(account.timezone);
              setTzOpen(true);
            }}
          >
            <Globe /> Change timezone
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
        <DialogContent title="Account timezone" description="Used to schedule posts and analyse best times for this account.">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const r = await tz.run({ id: account.id, timezone: String(new FormData(e.currentTarget).get("tz")) });
              if (r?.ok) setTzOpen(false);
            }}
            className="space-y-4"
          >
            <Field label="Timezone" htmlFor="tz" hint="Region/City, e.g. Asia/Kolkata for India. Start typing to see suggestions.">
              <Input
                id="tz"
                name="tz"
                defaultValue={account.timezone}
                required
                list={`tz-list-${account.id}`}
                aria-describedby="tz-msg"
                onChange={(e) => setTzDraft(e.target.value)}
              />
              <datalist id={`tz-list-${account.id}`}>
                {TIMEZONE_SUGGESTIONS.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
              <LocalTimePreview timezone={tzDraft} />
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
