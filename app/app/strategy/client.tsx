"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CalendarPlus, Lightbulb, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/tabs";
import { EmptyState } from "@/components/ui/misc";
import { PlatformIcon } from "@/components/domain";
import { useAction } from "@/components/use-action";
import { GOALS } from "@/lib/content";
import { FORMAT_LABELS, type Format } from "@/lib/platforms";
import type { ProposedItem } from "@/lib/strategy";
import { cn, formatPercent } from "@/lib/utils";
import { addPlanToCalendar, deletePillar, proposeWeek, savePillar } from "./actions";

type Pillar = { id: string; name: string; description: string; objective: string; color: string; active: boolean; posts: number; engagementRate: number | null };

const COLORS = ["#4f46e5", "#0284c7", "#16a34a", "#d97706", "#dc2626", "#7c3aed", "#db2777", "#0d9488"];
const fmtDay = (key: string) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

export function StrategyClient({
  pillars,
  overall,
  insights,
  accounts,
  defaultWeekStart,
  timezone,
  canEdit,
}: {
  pillars: Pillar[];
  overall: number | null;
  insights: { title: string; detail: string }[];
  accounts: { id: string; label: string; platform: string }[];
  defaultWeekStart: string;
  timezone: string;
  canEdit: boolean;
}) {
  const [editing, setEditing] = React.useState<Partial<Pillar> | null>(null);
  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card>
          <CardHeader
            title="Content pillars"
            description="Engagement rate over the last 90 days. Your overall average is shown for comparison."
            action={
              canEdit && (
                <Button size="sm" variant="secondary" onClick={() => setEditing({ objective: "engagement", color: COLORS[pillars.length % COLORS.length], active: true })}>
                  <Plus /> Add pillar
                </Button>
              )
            }
          />
          {pillars.length === 0 ? (
            <EmptyState title="No pillars yet" description="Add 3–6 recurring themes, e.g. education, behind the scenes, offers." className="border-t border-border" />
          ) : (
            <ul className="divide-y divide-border border-t border-border">
              {pillars.map((p) => (
                <li key={p.id} className={cn("flex items-center gap-4 px-5 py-3.5", !p.active && "opacity-60")}>
                  <span className="size-3 shrink-0 rounded-full" style={{ background: p.color }} />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {p.name}
                      <Badge>{GOALS.find((g) => g.value === p.objective)?.label ?? p.objective}</Badge>
                      {!p.active && <Badge tone="neutral">Paused</Badge>}
                    </p>
                    {p.description && <p className="mt-0.5 truncate text-xs text-muted">{p.description}</p>}
                  </div>
                  <div className="hidden w-40 text-right text-xs sm:block">
                    <p className={cn("font-medium tabular", p.engagementRate !== null && overall !== null && p.engagementRate > overall ? "text-success" : "text-fg")}>
                      {p.posts ? formatPercent(p.engagementRate) : "—"}
                    </p>
                    <p className="text-muted">{p.posts} posts</p>
                  </div>
                  {canEdit && (
                    <Button size="icon-sm" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}>
                      <Pencil />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Recommendations" description="Based on your goals and recent results." />
          <CardBody>
            {insights.length === 0 ? (
              <p className="text-sm text-muted">Your pillar mix looks balanced for the data available. Keep tagging posts so this stays accurate.</p>
            ) : (
              <ul className="space-y-3">
                {insights.map((i) => (
                  <li key={i.title} className="flex gap-2.5 rounded-lg border border-border p-3">
                    <Lightbulb className="mt-0.5 size-4 shrink-0 text-warning" />
                    <div>
                      <p className="text-sm font-medium">{i.title}</p>
                      <p className="mt-0.5 text-xs text-muted">{i.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>

      {canEdit && <WeeklyPlanner accounts={accounts} defaultWeekStart={defaultWeekStart} timezone={timezone} hasPillars={pillars.some((p) => p.active)} />}
      {editing && <PillarDialog pillar={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function PillarDialog({ pillar, onClose }: { pillar: Partial<Pillar>; onClose: () => void }) {
  const router = useRouter();
  const [v, setV] = React.useState({ name: pillar.name ?? "", description: pillar.description ?? "", objective: pillar.objective ?? "engagement", color: pillar.color ?? COLORS[0]!, active: pillar.active ?? true });
  const done = () => {
    onClose();
    router.refresh();
  };
  const save = useAction(savePillar, { onSuccess: done });
  const del = useAction(deletePillar, { onSuccess: done });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={pillar.id ? "Edit pillar" : "Add pillar"} description="A pillar is a recurring theme with a clear purpose.">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.run({ id: pillar.id, ...v, objective: v.objective as never });
          }}
        >
          <Field label="Name" htmlFor="pname" error={save.fieldErrors.name}>
            <Input id="pname" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} autoFocus />
          </Field>
          <Field label="Description" htmlFor="pdesc" optional>
            <Textarea id="pdesc" className="min-h-16" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Objective" htmlFor="pobj">
              <Select id="pobj" value={v.objective} onChange={(e) => setV({ ...v, objective: e.target.value })}>
                {GOALS.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Colour">
              <div className="flex flex-wrap gap-1.5 pt-1">
                {COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Colour ${c}`}
                    aria-pressed={v.color === c}
                    onClick={() => setV({ ...v, color: c })}
                    className={cn("size-6 rounded-full ring-offset-2", v.color === c && "ring-2 ring-fg")}
                    style={{ background: c }}
                  />
                ))}
              </div>
            </Field>
          </div>
          <label className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5 text-sm">
            <span>
              Active
              <span className="block text-xs text-muted">Paused pillars are excluded from plans and recommendations.</span>
            </span>
            <Switch checked={v.active} onCheckedChange={(active) => setV({ ...v, active })} />
          </label>
          <div className="flex items-center justify-between pt-1">
            {pillar.id ? (
              <ConfirmDialog
                trigger={
                  <Button variant="danger-ghost" size="sm">
                    <Trash2 /> Delete
                  </Button>
                }
                title="Delete this pillar?"
                description="Posts tagged with it keep their content but lose the tag, and pillar comparisons will no longer include them."
                confirmLabel="Delete pillar"
                onConfirm={() => del.run({ id: pillar.id! })}
              />
            ) : (
              <span />
            )}
            <Button type="submit" loading={save.pending}>
              Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function WeeklyPlanner({ accounts, defaultWeekStart, timezone, hasPillars }: { accounts: { id: string; label: string; platform: string }[]; defaultWeekStart: string; timezone: string; hasPillars: boolean }) {
  const router = useRouter();
  const [weekStart, setWeekStart] = React.useState(defaultWeekStart);
  const [perWeek, setPerWeek] = React.useState(3);
  const [selected, setSelected] = React.useState(accounts.map((a) => a.id));
  const [items, setItems] = React.useState<ProposedItem[] | null>(null);
  const propose = useAction(proposeWeek, { onSuccess: (r) => setItems((r.data as { items: ProposedItem[] }).items) });
  const add = useAction(addPlanToCalendar, { onSuccess: () => { setItems(null); router.push(`/app/calendar?view=week&week=${weekStart}`); } });

  return (
    <Card>
      <CardHeader title="Plan a week" description={`Generates a balanced set of ideas across your pillars and best times (${timezone.replace(/_/g, " ")}). You review everything before it's added.`} />
      <CardBody className="space-y-5">
        {accounts.length === 0 || !hasPillars ? (
          <p className="text-sm text-muted">{accounts.length === 0 ? "Connect an account to plan a week." : "Add an active pillar to plan a week."}</p>
        ) : (
          <>
            <div className="space-y-4">
              <Field label="Accounts">
                <div className="flex flex-wrap gap-2">
                  {accounts.map((a) => (
                    <label key={a.id} className={cn("flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[13px]", selected.includes(a.id) ? "border-primary bg-primary-soft text-primary" : "border-border")}>
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={selected.includes(a.id)}
                        onChange={(e) => setSelected((s) => (e.target.checked ? [...s, a.id] : s.filter((x) => x !== a.id)))}
                      />
                      <PlatformIcon platform={a.platform} size="sm" /> {a.label}
                    </label>
                  ))}
                </div>
              </Field>
              <div className="grid gap-4 sm:grid-cols-[200px_160px_auto] sm:items-end">
                <Field label="Week starting (Monday)" htmlFor="ws">
                  <Input id="ws" type="date" value={weekStart} onChange={(e) => setWeekStart(e.target.value)} />
                </Field>
                <Field label="Posts this week" htmlFor="pw">
                  <Select id="pw" value={perWeek} onChange={(e) => setPerWeek(Number(e.target.value))}>
                    {[2, 3, 4, 5, 6, 7].map((n) => (
                      <option key={n} value={n}>
                        {n} posts
                      </option>
                    ))}
                  </Select>
                </Field>
                <Button className="sm:justify-self-start" loading={propose.pending} onClick={() => propose.run({ weekStart, postsPerWeek: perWeek, accountIds: selected })}>
                  <Sparkles /> Propose plan
                </Button>
              </div>
            </div>

            {items && (
              <div className="space-y-3">
                {items.length === 0 ? (
                  <p className="text-sm text-muted">Nothing to propose with the current settings.</p>
                ) : (
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {items.map((it, idx) => (
                      <li key={idx} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start">
                        <div className="w-32 shrink-0 text-xs">
                          <p className="font-medium text-fg">{fmtDay(it.date)}</p>
                          <p className="text-muted">{it.time}</p>
                        </div>
                        <div className="min-w-0 flex-1">
                          <Input
                            aria-label="Idea title"
                            value={it.title}
                            onChange={(e) => setItems((s) => s!.map((x, j) => (j === idx ? { ...x, title: e.target.value } : x)))}
                            className="h-8 text-[13px]"
                          />
                          <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                            <PlatformIcon platform={accounts.find((a) => a.id === it.accountId)?.platform ?? "instagram"} size="sm" />
                            <Badge>{it.pillarName}</Badge>
                            <Badge>{FORMAT_LABELS[it.format as Format] ?? it.format}</Badge>
                            <span>{it.why}</span>
                          </p>
                          {it.duplicateOf && (
                            <p className="mt-1 flex items-center gap-1.5 text-xs text-warning">
                              <AlertTriangle className="size-3.5" /> Similar to an existing idea: “{it.duplicateOf}”
                            </p>
                          )}
                        </div>
                        <Button size="icon-sm" variant="ghost" aria-label="Remove idea" onClick={() => setItems((s) => s!.filter((_, j) => j !== idx))}>
                          <Trash2 />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                {items.length > 0 && (
                  <div className="flex justify-end gap-2">
                    <Button variant="ghost" onClick={() => setItems(null)}>
                      Discard
                    </Button>
                    <Button loading={add.pending} onClick={() => add.run({ items: items.map((i) => ({ ...i, format: i.format as Format })) })}>
                      <CalendarPlus /> Add {items.length} ideas to calendar
                    </Button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}
