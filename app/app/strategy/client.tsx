"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowUp, CalendarPlus, Check, Layers, Lightbulb, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/tabs";
import { EmptyState } from "@/components/ui/misc";
import { PlatformIcon } from "@/components/domain";
import { useAction } from "@/components/use-action";
import { FORMULAS } from "@/lib/analytics/metrics";
import { GOALS } from "@/lib/content";
import { FORMAT_LABELS, type Format } from "@/lib/platforms";
import type { ProposedItem } from "@/lib/strategy";
import { zoneCity } from "@/lib/time";
import { cn, formatPercent } from "@/lib/utils";
import { addPlanToCalendar, deletePillar, proposeWeek, savePillar } from "./actions";

type Pillar = { id: string; name: string; description: string; objective: string; color: string; active: boolean; posts: number; engagementRate: number | null };
/** An idea with the zone its date and time are in: its account's (postZone). */
type Proposed = ProposedItem & { timeZone: string };

const COLORS = ["#4f46e5", "#0284c7", "#16a34a", "#d97706", "#dc2626", "#7c3aed", "#db2777", "#0d9488"];
const fmtDay = (key: string) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** A pillar's rate, marked with an arrow (not only green) when it beats the overall average. */
function PillarRate({ pillar, overall }: { pillar: Pillar; overall: number | null }) {
  const above = pillar.posts > 0 && pillar.engagementRate !== null && overall !== null && pillar.engagementRate > overall;
  return (
    <span className={cn("font-medium tabular", above ? "text-success" : "text-fg")}>
      {above && <ArrowUp className="mr-0.5 inline size-3 align-[-1px]" aria-hidden />}
      {pillar.posts ? formatPercent(pillar.engagementRate) : "—"}
      {above && <span className="sr-only">, above your average</span>}
    </span>
  );
}

export function StrategyClient({
  pillars,
  overall,
  pillarsFooter,
  insights,
  accounts,
  defaultWeekStart,
  timezone,
  canEdit,
}: {
  pillars: Pillar[];
  overall: number | null;
  /** Source / last-synced / sample line, rendered on the server. */
  pillarsFooter?: React.ReactNode;
  insights: { title: string; detail: string }[];
  accounts: { id: string; label: string; platform: string }[];
  defaultWeekStart: string;
  timezone: string;
  canEdit: boolean;
}) {
  const [editing, setEditing] = React.useState<Partial<Pillar> | null>(null);
  const addPillar = () => setEditing({ objective: "engagement", color: COLORS[pillars.length % COLORS.length], active: true });
  return (
    <div className="space-y-6">
      {/* grid-cols-1 keeps the single column at viewport width; without it nowrap descriptions widen the track on phones. */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card className="min-w-0">
          <CardHeader
            title="Content pillars"
            tip={FORMULAS.engagementRate}
            description={
              <>
                Engagement rate over the last 90 days
                {overall !== null && (
                  <>
                    {" "}
                    · your average <span className="font-medium tabular text-fg-2">{formatPercent(overall)}</span>
                  </>
                )}
                . Pillars above your average are marked in green.
              </>
            }
            action={
              canEdit && (
                <Button size="sm" variant="secondary" onClick={addPillar}>
                  <Plus /> Add pillar
                </Button>
              )
            }
          />
          {pillars.length === 0 ? (
            <EmptyState
              icon={Layers}
              title="No pillars yet"
              description="Add 3–6 recurring themes, e.g. education, behind the scenes, offers."
              action={
                canEdit && (
                  <Button size="sm" onClick={addPillar}>
                    <Plus /> Add pillar
                  </Button>
                )
              }
              className="border-t border-border"
            />
          ) : (
            <>
              {/* Column labels, laid out like the rows so "Engagement rate" sits over the numbers. */}
              <div className="flex items-center gap-4 border-y border-border bg-subtle/60 px-5 py-2 text-xs font-medium text-muted" aria-hidden>
                <span className="size-3 shrink-0" />
                <span className="min-w-0 flex-1">Pillar</span>
                <span className="hidden w-28 shrink-0 whitespace-nowrap text-right sm:block">Engagement rate</span>
                {canEdit && <span className="w-8 shrink-0" />}
              </div>
              <ul className="divide-y divide-border">
                {pillars.map((p) => (
                  <li key={p.id} className="flex items-center gap-4 px-5 py-3.5">
                    <span className={cn("size-3 shrink-0 rounded-full", !p.active && "opacity-40")} style={{ background: p.color }} />
                    <div className="min-w-0 flex-1">
                      <p className={cn("flex flex-wrap items-center gap-2 text-sm font-medium", !p.active && "text-muted")}>
                        {p.name}
                        <Badge>{GOALS.find((g) => g.value === p.objective)?.label ?? p.objective}</Badge>
                        {!p.active && <Badge tone="neutral">Paused</Badge>}
                      </p>
                      {p.description && <p className="mt-0.5 truncate text-xs text-muted">{p.description}</p>}
                      <p className="mt-1 text-xs text-muted sm:hidden">
                        <PillarRate pillar={p} overall={overall} /> · {p.posts} posts
                      </p>
                    </div>
                    <div className="hidden w-28 shrink-0 text-right text-xs sm:block">
                      <p>
                        <PillarRate pillar={p} overall={overall} />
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
              {pillarsFooter}
            </>
          )}
        </Card>

        <Card className="min-w-0 xl:self-start">
          <CardHeader title="Recommendations" description="Based on your goals and recent results." />
          <CardBody>
            {insights.length === 0 ? (
              <p className="text-sm text-muted">Your pillar mix looks balanced for the data available. Keep tagging posts so this stays accurate.</p>
            ) : (
              <ul className="divide-y divide-border">
                {insights.map((i) => (
                  <li key={i.title} className="flex gap-3 py-3 first:pt-0 last:pb-0">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-warning-soft text-warning" aria-hidden>
                      <Lightbulb className="size-3.5" />
                    </span>
                    <div className="min-w-0">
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

      {canEdit && (
        <WeeklyPlanner
          accounts={accounts}
          defaultWeekStart={defaultWeekStart}
          timezone={timezone}
          hasPillars={pillars.some((p) => p.active)}
          hasAnyPillars={pillars.length > 0}
          onAddPillar={addPillar}
        />
      )}
      {editing && <PillarDialog pillar={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function PillarDialog({ pillar, onClose }: { pillar: Partial<Pillar>; onClose: () => void }) {
  const [v, setV] = React.useState({ name: pillar.name ?? "", description: pillar.description ?? "", objective: pillar.objective ?? "engagement", color: pillar.color ?? COLORS[0]!, active: pillar.active ?? true });
  const done = () => {
    onClose();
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
          <label className="flex items-center justify-between rounded-2xl border border-border px-3 py-2.5 text-sm">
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

function WeeklyPlanner({
  accounts,
  defaultWeekStart,
  timezone,
  hasPillars,
  hasAnyPillars,
  onAddPillar,
}: {
  accounts: { id: string; label: string; platform: string }[];
  defaultWeekStart: string;
  timezone: string;
  hasPillars: boolean;
  hasAnyPillars: boolean;
  onAddPillar: () => void;
}) {
  const router = useRouter();
  const [weekStart, setWeekStart] = React.useState(defaultWeekStart);
  const [perWeek, setPerWeek] = React.useState(3);
  const [selected, setSelected] = React.useState(accounts.map((a) => a.id));
  const [items, setItems] = React.useState<Proposed[] | null>(null);
  const propose = useAction(proposeWeek, { onSuccess: (r) => setItems((r.data as { items: Proposed[] }).items) });
  const add = useAction(addPlanToCalendar, { onSuccess: () => { setItems(null); router.push(`/app/calendar?view=week&week=${weekStart}`); } });
  // Once ideas exist, "Add to calendar" is the one primary action.
  const hasIdeas = !!items && items.length > 0;

  return (
    <Card>
      <CardHeader
        title="Plan a week"
        description={`Generates a balanced set of ideas across your pillars and best times, in each account's time zone (${timezone.replace(/_/g, " ")} unless the account has its own). You review everything before it's added.`}
      />
      <CardBody className="space-y-5">
        {accounts.length === 0 ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="text-sm text-muted">Planning needs at least one connected account.</p>
            <ButtonLink href="/app/accounts" variant="secondary" size="sm">
              Connect an account
            </ButtonLink>
          </div>
        ) : !hasPillars ? (
          hasAnyPillars ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <p className="text-sm text-muted">All pillars are paused. Resume one or add a new one to plan a week.</p>
              <Button variant="secondary" size="sm" onClick={onAddPillar}>
                <Plus /> Add pillar
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted">Add a pillar above to start planning.</p>
          )
        ) : (
          <>
            <div className="space-y-4">
              <Field label="Accounts" hint={selected.length === 0 ? "Select at least one account." : undefined}>
                <div role="group" aria-label="Accounts" className="flex flex-wrap gap-2">
                  {accounts.map((a) => {
                    const on = selected.includes(a.id);
                    return (
                      <label
                        key={a.id}
                        className={cn(
                          "flex cursor-pointer items-center gap-2 rounded-2xl border px-2.5 py-1.5 text-[13px] transition-colors",
                          // The checkbox is sr-only, so show its keyboard focus on the chip.
                          "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary",
                          on ? "border-primary bg-primary-soft text-primary" : "border-border bg-surface text-fg-2 hover:border-border-strong hover:bg-subtle",
                        )}
                      >
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={on}
                          onChange={(e) => setSelected((s) => (e.target.checked ? [...s, a.id] : s.filter((x) => x !== a.id)))}
                        />
                        {on ? <Check className="size-3.5 shrink-0" aria-hidden /> : <span className="size-3.5 shrink-0 rounded-full border border-border-strong" aria-hidden />}
                        <PlatformIcon platform={a.platform} size="sm" /> {a.label}
                      </label>
                    );
                  })}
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
                <Button
                  className="sm:justify-self-start"
                  variant={hasIdeas ? "secondary" : "primary"}
                  loading={propose.pending}
                  disabled={selected.length === 0}
                  onClick={() => propose.run({ weekStart, postsPerWeek: perWeek, accountIds: selected })}
                >
                  <Sparkles /> Propose plan
                </Button>
              </div>
            </div>

            {items && (
              <div className="space-y-3">
                {items.length === 0 ? (
                  <p className="text-sm text-muted">Nothing to propose with the current settings.</p>
                ) : (
                  <ul className="divide-y divide-border rounded-2xl border border-border">
                    {items.map((it, idx) => (
                      <li key={idx} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start">
                        <div className="w-32 shrink-0 text-xs">
                          <p className="font-medium text-fg">{fmtDay(it.date)}</p>
                          <p className="text-muted">
                            {it.time}
                            {it.timeZone && it.timeZone !== timezone ? ` ${zoneCity(it.timeZone)} time` : ""}
                          </p>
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
                  <div className="flex flex-wrap justify-end gap-2">
                    <ConfirmDialog
                      trigger={<Button variant="ghost">Discard</Button>}
                      title="Discard these ideas?"
                      description="Your edits to these ideas will be lost."
                      confirmLabel="Discard"
                      onConfirm={() => setItems(null)}
                    />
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
