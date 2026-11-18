"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { useAction } from "@/components/use-action";
import { updateWorkspace, updateProfile, changePassword, deleteWorkspace, updateDigestPreference, updateReportBranding } from "./actions";
import { cleanColor, cleanLogoUrl } from "@/lib/report-branding";
import { cn } from "@/lib/utils";
import { Switch } from "@/components/ui/tabs";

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

export function WorkspaceForm({ name, timezone }: { name: string; timezone: string }) {
  const [form, setForm] = React.useState({ name, timezone });
  const { run, pending, fieldErrors } = useAction(updateWorkspace);
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(form);
      }}
    >
      <Field label="Workspace name" htmlFor="ws-name" error={fieldErrors.name}>
        <Input id="ws-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </Field>
      <Field label="Timezone" htmlFor="ws-tz" error={fieldErrors.timezone} hint="Region/City, e.g. Asia/Kolkata for India. Start typing to see suggestions.">
        <Input
          id="ws-tz"
          value={form.timezone}
          onChange={(e) => setForm({ ...form, timezone: e.target.value })}
          list="tz-list"
          aria-describedby="ws-tz-msg"
          aria-invalid={fieldErrors.timezone ? true : undefined}
        />
        <datalist id="tz-list">
          {["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "America/New_York", "America/Los_Angeles", "Australia/Sydney"].map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
        <LocalTimePreview timezone={form.timezone} />
      </Field>
      <div className="flex justify-end">
        <Button type="submit" loading={pending}>
          Save changes
        </Button>
      </div>
    </form>
  );
}

export function ProfileForm({ name }: { name: string }) {
  const [value, setValue] = React.useState(name);
  const { run, pending, fieldErrors } = useAction(updateProfile);
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run({ name: value });
      }}
    >
      <Field label="Full name" htmlFor="pf-name" error={fieldErrors.name}>
        <Input id="pf-name" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="name" />
      </Field>
      <div className="flex justify-end">
        <Button type="submit" loading={pending}>
          Save
        </Button>
      </div>
    </form>
  );
}

export function ReportBrandingForm({
  initial,
  workspaceName,
  canWhiteLabel,
}: {
  initial: { name: string; color: string; logoUrl: string; hideCredit: boolean };
  workspaceName: string;
  canWhiteLabel: boolean;
}) {
  const [f, setF] = React.useState(initial);
  const [logoOk, setLogoOk] = React.useState(true);
  const { run, pending, fieldErrors } = useAction(updateReportBranding);
  const color = cleanColor(f.color);
  const logo = cleanLogoUrl(f.logoUrl);
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run({ ...f, hideCredit: canWhiteLabel && f.hideCredit });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Agency or brand name" htmlFor="rb-name" optional hint="Shown as “Prepared by …” on every report." error={fieldErrors.name}>
          <Input id="rb-name" value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Pixel Studio" />
        </Field>
        <Field label="Brand colour" htmlFor="rb-color" optional hint="Used for the accent bar, not for text." error={fieldErrors.color}>
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Pick brand colour"
              value={color ?? "#4f46e5"}
              onChange={(e) => setF({ ...f, color: e.target.value })}
              className="h-10 w-12 shrink-0 cursor-pointer rounded-2xl border border-border bg-surface p-1"
            />
            <Input id="rb-color" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} placeholder="#4f46e5" maxLength={7} />
          </div>
        </Field>
      </div>
      <Field
        label="Logo image link"
        htmlFor="rb-logo"
        optional
        hint="A full https:// link to a PNG, JPG or SVG of your logo (uploads aren't available yet)."
        error={fieldErrors.logoUrl ?? (f.logoUrl && !logo ? ["Use a full https:// link to an image"] : undefined)}
      >
        <Input id="rb-logo" value={f.logoUrl} onChange={(e) => { setF({ ...f, logoUrl: e.target.value }); setLogoOk(true); }} placeholder="https://example.com/logo.png" />
      </Field>
      <label className={cn("flex items-start gap-2.5 text-sm", !canWhiteLabel && "opacity-60")}>
        <input
          type="checkbox"
          className="mt-0.5 size-4 accent-[var(--color-primary)]"
          checked={canWhiteLabel && f.hideCredit}
          disabled={!canWhiteLabel}
          onChange={(e) => setF({ ...f, hideCredit: e.target.checked })}
        />
        <span>
          <span className="font-medium text-fg">Remove the “Generated with RF Media” line</span>
          <span className="block text-xs text-muted">{canWhiteLabel ? "Reports then carry only your branding." : "Part of the Agency plan."}</span>
        </span>
      </label>

      {/* Live preview of the report header. */}
      <div className="overflow-hidden rounded-2xl border border-border bg-surface">
        <div className="h-1.5" style={{ background: color ?? "var(--color-brand)" }} aria-hidden />
        <div className="flex items-center gap-3 px-4 py-3">
          {logo && logoOk && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt="" referrerPolicy="no-referrer" onError={() => setLogoOk(false)} className="h-9 max-w-32 object-contain" />
          )}
          <div className="min-w-0">
            <p className="text-xs text-muted">{f.name.trim() ? `Prepared by ${f.name.trim()} for` : "Report for"}</p>
            <p className="truncate text-sm font-semibold text-fg">{workspaceName}</p>
          </div>
        </div>
        {!logoOk && <p className="px-4 pb-3 text-xs text-danger">That logo link didn&apos;t load as an image. Check the link opens an image in your browser.</p>}
      </div>

      <div className="flex justify-end">
        <Button type="submit" loading={pending}>
          Save branding
        </Button>
      </div>
    </form>
  );
}

export function DigestToggle({ enabled, workspaceName }: { enabled: boolean; workspaceName: string }) {
  const [on, setOn] = React.useState(enabled);
  const { run, pending } = useAction(updateDigestPreference);
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <label htmlFor="digest-toggle" className="text-sm font-medium text-fg">
          Weekly summary email
        </label>
        <p className="mt-0.5 text-[13px] text-muted">
          Every Monday morning: last week&apos;s numbers for {workspaceName}, the Growth Advisor&apos;s take, and what&apos;s scheduled this week.
        </p>
      </div>
      <Switch
        id="digest-toggle"
        checked={on}
        disabled={pending}
        onCheckedChange={async (v) => {
          setOn(v);
          const r = await run({ enabled: v });
          if (!r?.ok) setOn(!v);
        }}
      />
    </div>
  );
}

export function PasswordForm() {
  const ref = React.useRef<HTMLFormElement>(null);
  const { run, pending, fieldErrors } = useAction(changePassword, { onSuccess: () => ref.current?.reset() });
  return (
    <form
      ref={ref}
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        run({ currentPassword: String(f.get("currentPassword") ?? ""), newPassword: String(f.get("newPassword") ?? "") });
      }}
    >
      <Field label="Current password" htmlFor="pw-current" error={fieldErrors.currentPassword}>
        <Input id="pw-current" name="currentPassword" type="password" autoComplete="current-password" />
      </Field>
      <Field label="New password" htmlFor="pw-new" error={fieldErrors.newPassword} hint="At least 10 characters, with a letter and a number.">
        <Input id="pw-new" name="newPassword" type="password" autoComplete="new-password" />
      </Field>
      <div className="flex justify-end">
        <Button type="submit" loading={pending}>
          Change password
        </Button>
      </div>
    </form>
  );
}

export function DeleteWorkspace({ name }: { name: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [typed, setTyped] = React.useState("");
  const { run, pending } = useAction(deleteWorkspace, {
    onSuccess: (r) => {
      setOpen(false);
      router.push((r.data as { redirect: string }).redirect);
      router.refresh();
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setTyped("");
      }}
    >
      <DialogTrigger asChild>
        <Button variant="danger">
          <Trash2 /> Delete workspace
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Delete this workspace?"
        description="All content, connected accounts, analytics, campaigns, leads and reports will be permanently deleted. Stored access tokens are deleted too."
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button variant="danger" disabled={typed !== name} loading={pending} onClick={() => run({ confirmName: typed })}>
              Delete permanently
            </Button>
          </>
        }
      >
        <Field label={`Type “${name}” to confirm`} htmlFor="del-confirm">
          <Input id="del-confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </Field>
      </DialogContent>
    </Dialog>
  );
}
