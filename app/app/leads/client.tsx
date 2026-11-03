"use client";

import * as React from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { MoreHorizontal, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger, ConfirmDialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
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

function LeadFormFields({ form, setForm, errors, campaigns, links }: { form: LeadForm; setForm: (f: LeadForm) => void; errors: Record<string, string[] | undefined>; campaigns: Option[]; links: Option[] }) {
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
                {s[0]!.toUpperCase() + s.slice(1)}
              </option>
            ))}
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
          <Input id="ld-value" type="number" min={0} inputMode="decimal" value={form.valueAmount} onChange={(e) => setForm({ ...form, valueAmount: e.target.value })} />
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
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${lead.name}`}>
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
        </MenuContent>
      </Menu>
      <ConfirmDialog
        trigger={
          <Button variant="ghost" size="icon-sm" aria-label={`Delete ${lead.name}`}>
            <Trash2 />
          </Button>
        }
        title="Delete this lead?"
        description={`${lead.name} will be permanently removed, including any value recorded for it.`}
        confirmLabel="Delete lead"
        onConfirm={() => del.run({ id: lead.id })}
      />
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent
          title="Edit lead"
          className="max-w-xl"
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
          <LeadFormFields form={form} setForm={setForm} errors={save.fieldErrors} campaigns={campaigns} links={links} />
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

export function LeadStatusSelect({ id, status }: { id: string; status: string }) {
  const { run, pending } = useAction(setLeadStatus);
  return (
    <select
      aria-label="Lead status"
      value={status}
      disabled={pending}
      onChange={(e) => run({ id, status: e.target.value as never })}
      className={cn("h-7 rounded-md border border-border bg-surface px-2 text-xs font-medium", STATUS_STYLES[status])}
    >
      {LEAD_STATUS_OPTIONS.map((s) => (
        <option key={s.value} value={s.value}>
          {s.label}
        </option>
      ))}
    </select>
  );
}

export function LeadFilters({ q, status }: { q: string; status: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [query, setQuery] = React.useState(q);
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    router.replace(`${pathname}?${next.toString()}`);
  };
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        update("q", query.trim());
      }}
      role="search"
    >
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-faint" />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search leads" className="h-8 w-44 pl-8" aria-label="Search leads" />
      </div>
      <Select value={status} onChange={(e) => update("status", e.target.value)} className="h-8 w-36" aria-label="Filter by status">
        <option value="">All statuses</option>
        {LEAD_STATUS_OPTIONS.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </Select>
    </form>
  );
}
