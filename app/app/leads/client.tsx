"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { MoreHorizontal, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { useNavigate } from "@/components/nav-progress";
import { useAction } from "@/components/use-action";
import { cn } from "@/lib/utils";
import { saveLead, setLeadStatus, deleteLead } from "./actions";

export const LEAD_STATUS_OPTIONS = [
  { value: "new", label: "New" },
  { value: "contacted", label: "Contacted" },
  { value: "qualified", label: "Qualified" },
  { value: "won", label: "Won" },
  { value: "lost", label: "Lost" },
];
const SOURCES = ["manual", "instagram", "facebook", "linkedin", "youtube", "whatsapp", "website", "phone", "referral", "other"];

// Kept in sync with the copy in ./page.tsx (the server page can't call a helper exported from this "use client" module).
const SOURCE_LABELS: Record<string, string> = { tracked_link: "Tracked link", whatsapp: "WhatsApp", linkedin: "LinkedIn", youtube: "YouTube" };
function sourceLabel(source: string) {
  if (SOURCE_LABELS[source]) return SOURCE_LABELS[source];
  const s = source.replace(/_/g, " ");
  return s ? s[0]!.toUpperCase() + s.slice(1) : s;
}

type LeadForm = {
  id?: string;
  name: string;
  contact: string;
  source: string;
  campaignId: string;
  trackedLinkId: string;
  status: string;
  valueAmount: string;
  notes: string;
};
type Option = { id: string; name?: string; label?: string };

const EMPTY: LeadForm = { name: "", contact: "", source: "manual", campaignId: "", trackedLinkId: "", status: "new", valueAmount: "", notes: "" };

function LeadFormFields({
  form,
  setForm,
  errors,
  campaigns,
  links,
  extraSource,
}: {
  form: LeadForm;
  setForm: (f: LeadForm) => void;
  errors: Record<string, string[] | undefined>;
  campaigns: Option[];
  links: Option[];
  /** The lead's saved source; listed even when it isn't one of SOURCES, so Edit shows the real value and it can be restored. */
  extraSource?: string;
}) {
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="ld-name" error={errors.name}>
          <Input id="ld-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
        </Field>
        <Field label="Contact" htmlFor="ld-contact" optional hint="Email or phone. Store only what you need.">
          <Input id="ld-contact" value={form.contact} onChange={(e) => setForm({ ...form, contact: e.target.value })} />
        </Field>
        <Field label="Source" htmlFor="ld-source">
          <Select id="ld-source" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>
            {SOURCES.map((s) => (
              <option key={s} value={s}>
                {sourceLabel(s)}
              </option>
            ))}
            {extraSource && !SOURCES.includes(extraSource) && <option value={extraSource}>{sourceLabel(extraSource)}</option>}
          </Select>
        </Field>
        <Field label="Status" htmlFor="ld-status">
          <Select id="ld-status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            {LEAD_STATUS_OPTIONS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Campaign" htmlFor="ld-campaign" optional>
          <Select id="ld-campaign" value={form.campaignId} onChange={(e) => setForm({ ...form, campaignId: e.target.value })}>
            <option value="">None</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Tracked link" htmlFor="ld-link" optional>
          <Select id="ld-link" value={form.trackedLinkId} onChange={(e) => setForm({ ...form, trackedLinkId: e.target.value })}>
            <option value="">None</option>
            {links.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Value (₹)" htmlFor="ld-value" optional error={errors.valueAmount} hint="Expected or actual sale value.">
          <Input id="ld-value" inputMode="decimal" placeholder="e.g. 2500" value={form.valueAmount} onChange={(e) => setForm({ ...form, valueAmount: e.target.value })} />
        </Field>
      </div>
      <Field label="Notes" htmlFor="ld-notes" optional>
        <Textarea id="ld-notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
      </Field>
    </div>
  );
}

function toInput(form: LeadForm) {
  return {
    ...form,
    campaignId: form.campaignId || null,
    trackedLinkId: form.trackedLinkId || null,
    valueAmount: form.valueAmount === "" ? null : form.valueAmount,
  } as never;
}

export function LeadDialog({ campaigns, links }: { campaigns: Option[]; links: Option[] }) {
  const [open, setOpen] = React.useState(false);
  const [form, setForm] = React.useState<LeadForm>(EMPTY);
  const { run, pending, fieldErrors } = useAction(saveLead, { onSuccess: () => setOpen(false) });
  React.useEffect(() => {
    if (open) setForm(EMPTY);
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus /> Add lead
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Add lead"
        description="Record an enquiry from social media."
        className="max-w-xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button loading={pending} onClick={() => run(toInput(form))}>
              Add lead
            </Button>
          </>
        }
      >
        <LeadFormFields form={form} setForm={setForm} errors={fieldErrors} campaigns={campaigns} links={links} />
      </DialogContent>
    </Dialog>
  );
}

export function LeadRowActions({ lead, campaigns, links }: { lead: LeadForm & { id: string }; campaigns: Option[]; links: Option[] }) {
  const [editOpen, setEditOpen] = React.useState(false);
  const [form, setForm] = React.useState<LeadForm>(lead);
  const save = useAction(saveLead, { onSuccess: () => setEditOpen(false) });
  const del = useAction(deleteLead);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  // Both dialogs open from a menu item that unmounts, so hand focus back to the ⋯ trigger on close.
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const restoreFocus = (e: Event) => {
    e.preventDefault();
    triggerRef.current?.focus();
  };
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Button ref={triggerRef} variant="ghost" size="icon-sm" aria-label={`Actions for ${lead.name}`}>
            <MoreHorizontal />
          </Button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem
            onSelect={() => {
              setForm(lead);
              setEditOpen(true);
            }}
          >
            <Pencil /> Edit
          </MenuItem>
          <MenuSeparator />
          <MenuItem destructive onSelect={() => setConfirmOpen(true)}>
            <Trash2 /> Delete lead
          </MenuItem>
        </MenuContent>
      </Menu>
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent
          title="Delete this lead?"
          description={`${lead.name} will be permanently removed, including any value recorded for it.`}
          onCloseAutoFocus={restoreFocus}
          footer={
            <>
              <Button variant="secondary" disabled={del.pending} onClick={() => setConfirmOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                loading={del.pending}
                onClick={async () => {
                  const r = await del.run({ id: lead.id });
                  if (r?.ok) setConfirmOpen(false);
                }}
              >
                Delete lead
              </Button>
            </>
          }
        />
      </Dialog>
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent
          title="Edit lead"
          className="max-w-xl"
          onCloseAutoFocus={restoreFocus}
          footer={
            <>
              <Button variant="secondary" onClick={() => setEditOpen(false)}>
                Cancel
              </Button>
              <Button loading={save.pending} onClick={() => save.run(toInput(form))}>
                Save changes
              </Button>
            </>
          }
        >
          <LeadFormFields form={form} setForm={setForm} errors={save.fieldErrors} campaigns={campaigns} links={links} extraSource={lead.source} />
        </DialogContent>
      </Dialog>
    </>
  );
}

const STATUS_STYLES: Record<string, string> = {
  new: "text-fg-2",
  contacted: "text-info",
  qualified: "text-warning",
  won: "text-success",
  lost: "text-muted",
};

export function LeadStatusSelect({ id, status, name, className }: { id: string; status: string; name?: string; className?: string }) {
  const { run, pending } = useAction(setLeadStatus);
  return (
    <Select
      aria-label={name ? `Status for ${name}` : "Lead status"}
      value={status}
      disabled={pending}
      onChange={(e) => run({ id, status: e.target.value as never })}
      className={cn("h-8 w-[120px] text-xs font-medium", STATUS_STYLES[status], className)}
    >
      {LEAD_STATUS_OPTIONS.map((s) => (
        <option key={s.value} value={s.value}>
          {s.label}
        </option>
      ))}
    </Select>
  );
}

export function LeadFilters({ q, status, sort }: { q: string; status: string; sort: string }) {
  const { push, pending } = useNavigate();
  const pathname = usePathname();
  const params = useSearchParams();
  const [query, setQuery] = React.useState(q);
  // Follow the URL when it changes from outside (the empty state's "Clear filters", Back/Forward).
  React.useEffect(() => setQuery(q), [q]);
  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    push(`${pathname}?${next.toString()}`);
  };
  return (
    <form
      className={cn("flex w-full flex-wrap items-center gap-2 sm:w-auto sm:flex-nowrap", pending && "opacity-70")}
      aria-busy={pending}
      onSubmit={(e) => {
        e.preventDefault();
        update({ q: query.trim() });
      }}
      role="search"
    >
      <div className="relative min-w-0 basis-full sm:w-56 sm:flex-none sm:basis-auto">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search leads"
          enterKeyHint="search"
          className="h-9 w-full pl-9"
          aria-label="Search leads"
        />
      </div>
      <Select value={status} onChange={(e) => update({ status: e.target.value })} className="w-32 shrink-0 sm:w-40" aria-label="Filter by status">
        <option value="">All statuses</option>
        {LEAD_STATUS_OPTIONS.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </Select>
      <Select value={sort} onChange={(e) => update({ sort: e.target.value })} className="w-36 shrink-0 sm:w-40" aria-label="Sort leads">
        <option value="">Newest first</option>
        <option value="score">Highest score</option>
      </Select>
      {(q || status) && (
        <Button
          variant="ghost"
          aria-label="Clear filters"
          className="shrink-0 max-sm:px-2.5"
          onClick={() => {
            setQuery("");
            update({ q: "", status: "" });
          }}
        >
          <X />
          <span className="max-sm:sr-only">Clear</span>
        </Button>
      )}
    </form>
  );
}
