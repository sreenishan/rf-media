"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Eye, Pause, Play, RotateCw, Send, Trash2, Webhook } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, Input } from "@/components/ui/input";
import { useAction } from "@/components/use-action";
import { WEBHOOK_EVENTS } from "@/lib/webhooks-events";
import { cn } from "@/lib/utils";
import { createWebhook, deleteWebhook, retryWebhookDelivery, revealWebhookSecret, sendTestWebhook, setWebhookActive } from "./webhook-actions";

export type EndpointView = {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  createdAt: string;
  deliveries: { id: string; event: string; status: string; attempts: number; responseStatus: number | null; lastError: string | null; createdAt: string; test: boolean }[];
};

const STATUS = {
  succeeded: { label: "Delivered", tone: "success" },
  pending: { label: "Sending", tone: "info" },
  failed: { label: "Retrying", tone: "warning" },
  dead: { label: "Failed", tone: "danger" },
} as const;

function CopyText({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <button
      type="button"
      aria-label={`Copy ${label}`}
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-primary hover:bg-primary-soft"
      onClick={async () => {
        await navigator.clipboard.writeText(value).catch(() => undefined);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {copied ? "Copied" : "Copy"}
    </button>
  );
}

function NewWebhook({ canAdd }: { canAdd: boolean }) {
  const router = useRouter();
  const [url, setUrl] = React.useState("");
  const [events, setEvents] = React.useState<string[]>(["lead.created", "lead.updated"]);
  const [secret, setSecret] = React.useState<string | null>(null);
  const { run, pending, fieldErrors } = useAction(createWebhook, {
    onSuccess: (r) => {
      setSecret((r.data as { secret: string }).secret);
      setUrl("");
      router.refresh();
    },
  });
  if (secret) {
    return (
      <div className="rounded-2xl border border-success/30 bg-success-soft p-4 text-sm">
        <p className="font-medium text-success">Webhook added. Copy its signing secret into your receiver if it checks signatures.</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <code className="min-w-0 rounded bg-surface px-2 py-1 text-xs break-all text-fg">{secret}</code>
          <CopyText value={secret} label="signing secret" />
        </div>
        <Button variant="secondary" size="sm" className="mt-3" onClick={() => setSecret(null)}>
          Done
        </Button>
      </div>
    );
  }
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        run({ url, events } as never);
      }}
    >
      <Field label="Webhook URL" htmlFor="wh-url" hint="From Zapier (“Webhooks by Zapier → Catch Hook”), Make (“Custom webhook”) or your CRM. Must start with https://" error={fieldErrors.url}>
        <Input id="wh-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://hooks.zapier.com/hooks/catch/…" disabled={!canAdd} />
      </Field>
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium text-fg">Send when</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {WEBHOOK_EVENTS.map((ev) => (
            <label key={ev.value} className="flex items-center gap-2 text-sm text-fg-2">
              <input
                type="checkbox"
                className="size-4 accent-[var(--color-primary)]"
                checked={events.includes(ev.value)}
                disabled={!canAdd}
                onChange={(e) => setEvents((s) => (e.target.checked ? [...s, ev.value] : s.filter((x) => x !== ev.value)))}
              />
              {ev.label}
            </label>
          ))}
        </div>
        {fieldErrors.events && <p className="mt-1 text-xs text-danger">{fieldErrors.events[0]}</p>}
      </fieldset>
      <Button type="submit" loading={pending} disabled={!canAdd || !url.trim() || events.length === 0}>
        <Webhook /> Add webhook
      </Button>
    </form>
  );
}

function EndpointCard({ ep, tz }: { ep: EndpointView; tz: string }) {
  const router = useRouter();
  const refresh = { onSuccess: () => router.refresh() };
  const toggle = useAction(setWebhookActive, refresh);
  const del = useAction(deleteWebhook, refresh);
  const test = useAction(sendTestWebhook, { onSuccess: () => setTimeout(() => router.refresh(), 2500) });
  const retry = useAction(retryWebhookDelivery, { onSuccess: () => setTimeout(() => router.refresh(), 2500) });
  const [secret, setSecret] = React.useState<string | null>(null);
  const reveal = useAction(revealWebhookSecret, { onSuccess: (r) => setSecret((r.data as { secret: string }).secret), success: () => undefined });
  const fmt = (iso: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: tz }).format(new Date(iso));

  return (
    <li className="rounded-2xl border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 text-sm break-all text-fg">{ep.url}</code>
            {!ep.active && <Badge tone="neutral">Paused</Badge>}
          </p>
          <p className="mt-1 text-xs text-muted">{ep.events.map((e) => WEBHOOK_EVENTS.find((x) => x.value === e)?.label ?? e).join(" · ")}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted">
            Signing secret:
            {secret ? (
              <>
                <code className="rounded bg-subtle px-1.5 py-0.5 break-all text-fg">{secret}</code>
                <CopyText value={secret} label="signing secret" />
              </>
            ) : (
              <button type="button" className="inline-flex items-center gap-1 text-primary hover:underline" onClick={() => reveal.run({ id: ep.id })}>
                <Eye className="size-3.5" /> Show
              </button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button variant="secondary" size="sm" loading={test.pending} onClick={() => test.run({ id: ep.id })}>
            <Send /> Send test
          </Button>
          <Button variant="ghost" size="sm" loading={toggle.pending} onClick={() => toggle.run({ id: ep.id, active: !ep.active })}>
            {ep.active ? <Pause /> : <Play />} {ep.active ? "Pause" : "Resume"}
          </Button>
          <Button
            variant="danger-ghost"
            size="sm"
            loading={del.pending}
            onClick={() => {
              if (confirm("Delete this webhook? Its delivery history is deleted too.")) del.run({ id: ep.id });
            }}
          >
            <Trash2 /> Delete
          </Button>
        </div>
      </div>

      <div className="mt-3 border-t border-border pt-3">
        <p className="mb-1.5 text-xs font-medium text-muted">Recent deliveries</p>
        {ep.deliveries.length === 0 ? (
          <p className="text-xs text-muted">None yet. Use “Send test”, or add or change a lead.</p>
        ) : (
          <ul className="space-y-1.5">
            {ep.deliveries.map((d) => {
              const s = STATUS[d.status as keyof typeof STATUS] ?? STATUS.pending;
              return (
                <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <Badge tone={s.tone}>{s.label}</Badge>
                  <span className="text-fg-2">
                    {d.event}
                    {d.test && " (test)"}
                  </span>
                  <span className="text-muted tabular">{d.responseStatus ? `HTTP ${d.responseStatus}` : d.lastError ?? ""}</span>
                  <span className="text-muted">
                    {d.attempts} attempt{d.attempts === 1 ? "" : "s"} · {fmt(d.createdAt)}
                  </span>
                  {(d.status === "dead" || d.status === "failed") && (
                    <button type="button" className={cn("inline-flex items-center gap-1 text-primary hover:underline", retry.pending && "opacity-60")} onClick={() => retry.run({ id: d.id })}>
                      <RotateCw className="size-3" /> Retry now
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </li>
  );
}

export function WebhooksPanel({ endpoints, canAdd, atLimit, tz }: { endpoints: EndpointView[]; canAdd: boolean; atLimit: boolean; tz: string }) {
  return (
    <div className="space-y-5">
      {endpoints.length > 0 && (
        <ul className="space-y-3">
          {endpoints.map((ep) => (
            <EndpointCard key={ep.id} ep={ep} tz={tz} />
          ))}
        </ul>
      )}
      {atLimit ? <p className="text-sm text-muted">You've reached the limit of webhooks for this workspace.</p> : <NewWebhook canAdd={canAdd} />}
    </div>
  );
}
