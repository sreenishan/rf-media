"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, ChevronDown, MoreHorizontal, Pencil, Plus, Link2, Trash2, Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger, ConfirmDialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useAction } from "@/components/use-action";
import { CopyButton } from "@/components/copy-button";
import { platformList } from "@/lib/platforms";
import { buildUtmUrl, suggestUtm } from "@/lib/utm";
import { saveCampaign, setCampaignStatus, createTrackedLink, deleteTrackedLink } from "./actions";

type CampaignForm = { id?: string; name: string; objective: string; description: string; startDate: string; endDate: string; status: string; spend: string };

const OBJECTIVES = ["awareness", "engagement", "leads", "sales", "retention"];
const STATUSES = ["planned", "active", "completed", "archived"];
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
/** Form strings → action input: empty dates and spend become null. */
function toInput(form: CampaignForm) {
  const { spend, ...rest } = form;
  return { ...rest, startDate: form.startDate || null, endDate: form.endDate || null, spendAmount: spend.trim() === "" ? null : Number(spend) } as never;
}

const CAMPAIGN_DESCRIPTION = "Campaigns group posts, tracked links and leads so you can compare results.";

/** Shared by both edit entry points (detail page and row menu) so they show the same fields and errors. */
function CampaignFields({
  form,
  setForm,
  fieldErrors,
  isNew,
  idPrefix,
}: {
  form: CampaignForm;
  setForm: (f: CampaignForm) => void;
  fieldErrors: Record<string, string[] | undefined>;
  isNew: boolean;
  idPrefix: string;
}) {
  // A new campaign can't start archived: it would vanish from the default list straight away.
  const statuses = isNew ? STATUSES.filter((s) => s !== "archived") : STATUSES;
  return (
    <div className="space-y-4">
      <Field label="Name" htmlFor={`${idPrefix}-name`} error={fieldErrors.name}>
        <Input id={`${idPrefix}-name`} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Diwali offer 2026" autoFocus />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Objective" htmlFor={`${idPrefix}-obj`}>
          <Select id={`${idPrefix}-obj`} value={form.objective} onChange={(e) => setForm({ ...form, objective: e.target.value })}>
            {OBJECTIVES.map((o) => (
              <option key={o} value={o}>
                {cap(o)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Status" htmlFor={`${idPrefix}-status`}>
          <Select id={`${idPrefix}-status`} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            {statuses.map((o) => (
              <option key={o} value={o}>
                {cap(o)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Start date" htmlFor={`${idPrefix}-start`} optional error={fieldErrors.startDate}>
          <Input id={`${idPrefix}-start`} type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
        </Field>
        <Field label="End date" htmlFor={`${idPrefix}-end`} optional error={fieldErrors.endDate}>
          <Input id={`${idPrefix}-end`} type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
        </Field>
      </div>
      <Field
        label="Spend (₹)"
        htmlFor={`${idPrefix}-spend`}
        optional
        hint="Ad spend plus other costs such as design or printing. Used to calculate ROI."
        error={fieldErrors.spendAmount}
      >
        <Input
          id={`${idPrefix}-spend`}
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          value={form.spend}
          onChange={(e) => setForm({ ...form, spend: e.target.value })}
          placeholder="e.g. 5000"
        />
      </Field>
      <Field label="Description" htmlFor={`${idPrefix}-desc`} optional>
        <Textarea
          id={`${idPrefix}-desc`}
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          placeholder="What's the offer, who's it for, and what does success look like?"
        />
      </Field>
    </div>
  );
}

export function CampaignDialog({ campaign, trigger }: { campaign?: CampaignForm; trigger?: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  const empty: CampaignForm = { name: "", objective: "leads", description: "", startDate: "", endDate: "", status: "planned", spend: "" };
  const [form, setForm] = React.useState<CampaignForm>(campaign ?? empty);
  const router = useRouter();
  const { run, pending, fieldErrors } = useAction(saveCampaign, {
    onSuccess: (r) => {
      setOpen(false);
      const id = (r.data as { id?: string } | undefined)?.id;
      if (!campaign && id) router.push(`/app/campaigns?c=${id}`);
    },
  });
  React.useEffect(() => {
    if (open) setForm(campaign ?? empty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button variant={campaign ? "secondary" : "primary"}>
            {campaign ? <Pencil /> : <Plus />}
            {campaign ? "Edit campaign" : "New campaign"}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent
        title={campaign ? "Edit campaign" : "New campaign"}
        description={CAMPAIGN_DESCRIPTION}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={pending}
              onClick={() => run(toInput(form))}
            >
              {campaign ? "Save changes" : "Create campaign"}
            </Button>
          </>
        }
      >
        <CampaignFields form={form} setForm={setForm} fieldErrors={fieldErrors} isNew={!campaign} idPrefix="c" />
      </DialogContent>
    </Dialog>
  );
}

export function CampaignRowActions({ campaign }: { campaign: CampaignForm & { id: string } }) {
  const router = useRouter();
  const [editOpen, setEditOpen] = React.useState(false);
  const status = useAction(setCampaignStatus);
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${campaign.name}`}>
            <MoreHorizontal />
          </Button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem onSelect={() => router.push(`/app/campaigns?c=${campaign.id}`)}>
            <Eye /> View details
          </MenuItem>
          <MenuItem onSelect={() => setEditOpen(true)}>
            <Pencil /> Edit
          </MenuItem>
          {campaign.status !== "archived" ? (
            <MenuItem onSelect={() => status.run({ id: campaign.id, status: "archived" })}>
              <Archive /> Archive
            </MenuItem>
          ) : (
            <MenuItem onSelect={() => status.run({ id: campaign.id, status: "planned" })}>
              <ArchiveRestore /> Restore
            </MenuItem>
          )}
        </MenuContent>
      </Menu>
      {editOpen && <ControlledCampaignDialog campaign={campaign} onClose={() => setEditOpen(false)} />}
    </>
  );
}

function ControlledCampaignDialog({ campaign, onClose }: { campaign: CampaignForm; onClose: () => void }) {
  const [form, setForm] = React.useState<CampaignForm>(campaign);
  const { run, pending, fieldErrors } = useAction(saveCampaign, { onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Edit campaign"
        description={CAMPAIGN_DESCRIPTION}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button loading={pending} onClick={() => run(toInput(form))}>
              Save changes
            </Button>
          </>
        }
      >
        <CampaignFields form={form} setForm={setForm} fieldErrors={fieldErrors} isNew={false} idPrefix="ce" />
      </DialogContent>
    </Dialog>
  );
}

export function LinkBuilderDialog({
  campaigns,
  defaultCampaignId,
  appUrl,
  variant = "primary",
}: {
  campaigns: { id: string; name: string }[];
  defaultCampaignId?: string;
  appUrl: string;
  variant?: "primary" | "secondary";
}) {
  const [open, setOpen] = React.useState(false);
  const [campaignId, setCampaignId] = React.useState(defaultCampaignId ?? "");
  const [platform, setPlatform] = React.useState("instagram");
  const [label, setLabel] = React.useState("");
  const [destination, setDestination] = React.useState("");
  const campaignName = campaigns.find((c) => c.id === campaignId)?.name;
  const [utm, setUtm] = React.useState(() => suggestUtm({ campaignName, platform }));
  const [created, setCreated] = React.useState<string | null>(null);
  const [touched, setTouched] = React.useState(false);
  const [utmOpen, setUtmOpen] = React.useState(false);
  const utmPanelId = React.useId();

  React.useEffect(() => {
    if (!touched) setUtm(suggestUtm({ campaignName, platform, placement: utm.content }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignName, platform]);

  React.useEffect(() => {
    if (open) {
      setCreated(null);
      setTouched(false);
      setUtmOpen(false);
      setLabel("");
      setDestination("");
      setCampaignId(defaultCampaignId ?? "");
    }
  }, [open, defaultCampaignId]);

  const { run, pending, fieldErrors } = useAction(createTrackedLink, {
    onSuccess: (r) => setCreated((r.data as { trackingCode: string }).trackingCode),
  });

  let preview = "";
  try {
    preview = destination ? buildUtmUrl(destination, utm) : "";
  } catch {
    preview = "";
  }
  const shortUrl = created ? `${appUrl.replace(/\/$/, "")}/l/${created}` : "";
  const utmErr = fieldErrors as Record<string, string[] | undefined>;
  // Never hide validation errors: zod reports nested utm errors under the top-level "utm" key.
  const utmVisible = utmOpen || Object.keys(fieldErrors).some((k) => k === "utm" || k.startsWith("utm."));
  const utmSummary = [utm.source, utm.medium, utm.campaign, utm.content, utm.term].filter(Boolean).join(" / ");

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={variant}>
          <Link2 /> New tracked link
        </Button>
      </DialogTrigger>
      <DialogContent
        title={created ? "Your tracked link is ready" : "New tracked link"}
        description={created ? "Use the short link in your bio, caption or story." : "We add UTM parameters so clicks appear in your web analytics, and count clicks on the short link."}
        className="max-w-xl"
        footer={
          created ? (
            <Button onClick={() => setOpen(false)}>Done</Button>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button loading={pending} onClick={() => run({ campaignId: campaignId || null, label, destinationUrl: destination, utm })}>
                Create link
              </Button>
            </>
          )
        }
      >
        {created ? (
          <div className="space-y-4">
            <div>
              <p className="mb-1.5 text-[13px] font-medium">Short link</p>
              <div className="flex items-center gap-2">
                <code className="h-8 min-w-0 flex-1 truncate rounded-lg border border-border bg-subtle px-3 py-0 text-sm leading-[30px]">{shortUrl}</code>
                <CopyButton value={shortUrl} />
              </div>
            </div>
            <div>
              <p className="mb-1.5 text-[13px] font-medium">Full URL with UTM parameters</p>
              <div className="flex items-start gap-2">
                <code className="min-w-0 flex-1 break-all rounded-lg border border-border bg-subtle px-3 py-2 text-xs">{preview}</code>
                <CopyButton value={preview} />
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <Field label="Destination URL" htmlFor="l-dest" error={fieldErrors.destinationUrl}>
              <Input id="l-dest" type="url" value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="https://yourwebsite.com/offer" autoFocus />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Label" htmlFor="l-label" error={fieldErrors.label}>
                <Input id="l-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Instagram bio" />
              </Field>
              <Field label="Campaign" htmlFor="l-campaign" optional>
                <Select id="l-campaign" value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
                  <option value="">No campaign</option>
                  {campaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="Where will you share it?" htmlFor="l-platform" tip="Sets sensible UTM source and medium values. You can fine-tune them under UTM parameters.">
              <Select id="l-platform" value={platform} onChange={(e) => setPlatform(e.target.value)}>
                {platformList.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                <option value="email">Email</option>
                <option value="whatsapp">WhatsApp</option>
              </Select>
            </Field>
            <div className="rounded-lg border border-border">
              <button
                type="button"
                aria-expanded={utmVisible}
                aria-controls={utmPanelId}
                onClick={() => setUtmOpen((o) => !o)}
                className="flex w-full items-center gap-2 rounded-lg px-4 py-2.5 text-left focus-visible:outline-offset-[-2px]"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-fg">UTM parameters</span>
                  {!utmVisible && utmSummary && (
                    <span className="block truncate text-xs text-muted">
                      {touched ? "Custom" : "Auto-filled"}: {utmSummary}
                    </span>
                  )}
                </span>
                <ChevronDown className={`size-4 shrink-0 text-muted transition-transform motion-reduce:transition-none ${utmVisible ? "rotate-180" : ""}`} />
              </button>
              <fieldset id={utmPanelId} hidden={!utmVisible} className="border-t border-border px-4 pt-3 pb-4">
                <legend className="sr-only">UTM parameters</legend>
                <p className="mb-3 text-xs text-muted">Tags that tell your web analytics where a visit came from. We fill them in from the platform and campaign.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {(["source", "medium", "campaign", "content", "term"] as const).map((k) => (
                    <Field key={k} label={`utm_${k}`} htmlFor={`utm-${k}`} optional={k === "content" || k === "term"} error={utmErr[`utm.${k}`] ?? (fieldErrors.utm && !utm[k] && k !== "content" && k !== "term" ? "Required" : undefined)}>
                      <Input
                        id={`utm-${k}`}
                        value={utm[k] ?? ""}
                        onChange={(e) => {
                          setTouched(true);
                          setUtm({ ...utm, [k]: e.target.value });
                        }}
                        placeholder={k === "content" ? "e.g. bio_link" : ""}
                      />
                    </Field>
                  ))}
                </div>
              </fieldset>
            </div>
            {preview && (
              <div>
                <p className="mb-1 text-xs font-medium text-muted">Preview</p>
                <p className="break-all rounded-lg bg-subtle px-3 py-2 text-xs text-fg-2">{preview}</p>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function DeleteLinkButton({ id, label }: { id: string; label: string }) {
  const { run } = useAction(deleteTrackedLink);
  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="icon-sm" aria-label={`Delete ${label}`}>
          <Trash2 />
        </Button>
      }
      title="Delete this tracked link?"
      description={`“${label}” will stop redirecting, so anyone using the short link will see an error. Click history is deleted too.`}
      confirmLabel="Delete link"
      onConfirm={() => run({ id })}
    />
  );
}
