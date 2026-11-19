"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Pause, Play, ShieldCheck, OctagonX, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/tabs";
import { useAction } from "@/components/use-action";
import { cn } from "@/lib/utils";
import { pausePublishingAction, resumePublishingAction, setAutomationModeAction, stopAllScheduledAction } from "./actions";
import { setPlanAutoContinue } from "../studio/plan/actions";

export function PublishingControls({ paused, scheduledCount, canPublish }: { paused: boolean; scheduledCount: number; canPublish: boolean }) {
  const router = useRouter();
  const refresh = { onSuccess: () => router.refresh() };
  const pause = useAction(pausePublishingAction, refresh);
  const resume = useAction(resumePublishingAction, refresh);
  const stop = useAction(stopAllScheduledAction, refresh);
  if (!canPublish) return <p className="text-xs text-muted">Only members who can publish can pause or stop publishing.</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {paused ? (
        <Button loading={resume.pending} onClick={() => resume.run({})}>
          <Play /> Resume publishing
        </Button>
      ) : (
        <ConfirmDialog
          destructive={false}
          title="Pause publishing?"
          description="Nothing will be published until someone resumes. Posts stay scheduled; any whose time passes during the pause go back to Approved when you resume, so nothing goes out late."
          confirmLabel="Pause publishing"
          onConfirm={() => pause.run({})}
          trigger={
            <Button variant="secondary" loading={pause.pending}>
              <Pause /> Pause publishing
            </Button>
          }
        />
      )}
      <ConfirmDialog
        title="Stop all scheduled publishing?"
        description={`${scheduledCount} scheduled post${scheduledCount === 1 ? "" : "s"} will move back to Approved and won't be published. You can schedule them again later.`}
        confirmLabel="Stop all"
        onConfirm={() => stop.run({})}
        trigger={
          <Button variant="danger" loading={stop.pending} disabled={scheduledCount === 0}>
            <OctagonX /> Stop all scheduled
          </Button>
        }
      />
    </div>
  );
}

export function ModeChooser({ mode, requireApproval, canEdit }: { mode: "approval" | "automatic"; requireApproval: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [consent, setConsent] = React.useState(false);
  const set = useAction(setAutomationModeAction, { onSuccess: () => { setOpen(false); setConsent(false); router.refresh(); } });

  const options = [
    { value: "approval" as const, icon: ShieldCheck, title: "Approval required", badge: "Recommended", text: "Automation writes drafts and sends them for approval. Nothing is scheduled until a person approves and schedules it." },
    { value: "automatic" as const, icon: Zap, title: "Fully automatic", badge: null, text: "Nothing to approve: a 7-day plan starts for all your connected accounts, the AI writes each post, removes claims it can't confirm, makes a branded photo or short video and schedules it (a post whose time has passed moves to the next free day). Posts that still can't go out are skipped and you're told why. Plans continue every period." },
  ];
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Automation mode">
        {options.map((o) => {
          const selected = mode === o.value;
          const blocked = o.value === "automatic" && requireApproval;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={!canEdit || selected || blocked || set.pending}
              onClick={() => (o.value === "automatic" ? setOpen(true) : set.run({ mode: "approval", consent: false }))}
              className={cn(
                "rounded-2xl border p-4 text-left transition-colors disabled:cursor-default",
                selected ? "border-primary/50 bg-primary-soft/50 ring-1 ring-primary/30" : "border-border hover:bg-subtle",
                (blocked || !canEdit) && !selected && "opacity-60",
              )}
            >
              <span className="flex items-center gap-2 text-sm font-semibold text-fg">
                <o.icon className="size-4 text-primary" /> {o.title}
                {o.badge && <span className="rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success">{o.badge}</span>}
                {selected && <span className="ml-auto text-xs font-medium text-primary">Current</span>}
              </span>
              <span className="mt-1.5 block text-[13px] text-fg-2">{o.text}</span>
              {blocked && <span className="mt-2 block text-xs text-warning">Not available while “Require approval before scheduling” is on (Team page).</span>}
            </button>
          );
        })}
      </div>
      {!canEdit && <p className="mt-2 text-xs text-muted">Only owners and admins can change the mode.</p>}
      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) setConsent(false); }}>
        <DialogContent
          title="Turn on fully automatic mode?"
          description="Read this before you continue."
          footer={
            <>
              <Button variant="secondary" onClick={() => setOpen(false)} disabled={set.pending}>
                Cancel
              </Button>
              <Button loading={set.pending} disabled={!consent} onClick={() => set.run({ mode: "automatic", consent: true })}>
                Turn on
              </Button>
            </>
          }
        >
          <ul className="list-disc space-y-1.5 pl-5 text-[13px] text-fg-2">
            <li>Every content plan post can be published without anyone reading it first, with a photo made for it automatically. Plans start and continue on their own, and posts that can't be finished are skipped instead of waiting for approval.</li>
            <li>AI can still make mistakes. It rewrites or removes claims it can't confirm and never posts [placeholders]; a post that still fails a check goes to Approvals instead.</li>
            <li>Reels and videos get a short video made from the post's words; if a video can't be made, the post goes out as a photo.</li>
            <li>Posts are only published to accounts where direct publishing is available; others get a reminder.</li>
            <li>You can pause or stop all publishing at any time on this page. This change is recorded in the audit log.</li>
          </ul>
          <label className="mt-4 flex items-start gap-2.5 text-sm text-fg">
            <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-primary)]" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            I understand that posts may be published without review, and I'm allowed to approve this for the business.
          </label>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function AutoContinueSwitch({ planId, enabled, disabled, label }: { planId: string; enabled: boolean; disabled?: boolean; label: string }) {
  const router = useRouter();
  const [on, setOn] = React.useState(enabled);
  const { run, pending } = useAction(setPlanAutoContinue, { onSuccess: () => router.refresh() });
  return (
    <Switch
      checked={on}
      disabled={disabled || pending}
      aria-label={label}
      onCheckedChange={async (v) => {
        setOn(v);
        const r = await run({ id: planId, enabled: v });
        if (!r?.ok) setOn(!v);
      }}
    />
  );
}
