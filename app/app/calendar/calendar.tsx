"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, CalendarRange, ChevronLeft, ChevronRight, List, Plus, AlertTriangle, FilterX, CalendarX2 } from "lucide-react";
import { toast } from "sonner";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, Field, Input } from "@/components/ui/input";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { EmptyState, Table, Td, Th } from "@/components/ui/misc";
import { PlatformIcon, StatusBadge } from "@/components/domain";
import { useAction } from "@/components/use-action";
import { CONTENT_STATUSES, STATUS_META, statusMeta } from "@/lib/content";
import { FORMAT_LABELS, platformList, type Format } from "@/lib/platforms";
import { timeZoneLabel, zonedWallTimeToUtc } from "@/lib/time";
import { cn } from "@/lib/utils";
import { quickCreate, scheduleContent, setPlannedDate } from "../content/actions";

export type CalItem = {
  id: string;
  title: string;
  status: string;
  format: string;
  platform: string | null;
  accountName: string | null;
  pillar: { name: string; color: string } | null;
  campaign: string | null;
  scheduledAt: string | null;
  localTime: string | null; // YYYY-MM-DDTHH:mm in workspace tz
  publishMode: string;
};

type Opt = { id: string; label: string; platform?: string };

function addDays(key: string, n: number) {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const fmtDay = (key: string, opts: Intl.DateTimeFormatOptions) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-IN", { ...opts, timeZone: "UTC" });
const fmtTime = (local: string) => {
  const [h, m] = local.slice(11, 16).split(":").map(Number);
  return `${((h! + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h! < 12 ? "am" : "pm"}`;
};

export function CalendarView(props: {
  view: "month" | "week" | "list";
  anchor: string;
  start: string;
  today: string;
  timezone: string;
  items: CalItem[];
  total: number;
  page: number;
  pageSize: number;
  gap: { from: string; days: number } | null;
  canCreate: boolean;
  canPublish: boolean;
  filters: Record<"platform" | "account" | "campaign" | "status" | "pillar", string>;
  options: { accounts: Opt[]; campaigns: Opt[]; pillars: Opt[] };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [quick, setQuick] = React.useState<string | null>(null);
  const [dragOver, setDragOver] = React.useState<string | null>(null);

  const href = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) (v ? p.set(k, v) : p.delete(k));
    return `${pathname}?${p.toString()}`;
  };

  const reschedule = useAction(scheduleContent, { onSuccess: () => router.refresh(), success: "Rescheduled." });
  const plan = useAction(setPlannedDate, { onSuccess: () => router.refresh() });

  const onDrop = async (dayKeyTarget: string, id: string) => {
    const item = props.items.find((i) => i.id === id);
    if (!item || item.localTime?.slice(0, 10) === dayKeyTarget) return;
    if (["published", "publishing"].includes(item.status)) return toast.error("Published posts can't be moved.");
    const time = item.localTime?.slice(11, 16) ?? "10:00";
    const when = zonedWallTimeToUtc(`${dayKeyTarget}T${time}`, props.timezone);
    if (item.status === "scheduled") {
      if (!props.canPublish) return toast.error("Your role can't reschedule posts.");
      await reschedule.run({ id, scheduledAt: when });
    } else {
      await plan.run({ id, date: when });
    }
  };

  const prevNext = (dir: -1 | 1) => {
    if (props.view === "week") return href({ week: addDays(props.start, dir * 7) });
    const [y, m] = props.anchor.split("-").map(Number);
    const d = new Date(Date.UTC(y!, m! - 1 + dir, 1));
    return href({ month: d.toISOString().slice(0, 7) });
  };
  const title =
    props.view === "week"
      ? `${fmtDay(props.start, { day: "numeric", month: "short" })} – ${fmtDay(addDays(props.start, 6), { day: "numeric", month: "short", year: "numeric" })}`
      : fmtDay(`${props.anchor}-01`, { month: "long", year: "numeric" });

  const byDay = new Map<string, CalItem[]>();
  for (const i of props.items) if (i.localTime) byDay.set(i.localTime.slice(0, 10), [...(byDay.get(i.localTime.slice(0, 10)) ?? []), i]);
  const anyFilter = Object.values(props.filters).some(Boolean);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="View" className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-subtle p-0.5">
            {([["month", CalendarDays, "Month"], ["week", CalendarRange, "Week"], ["list", List, "List"]] as const).map(([v, Icon, label]) => (
              <Link
                key={v}
                href={href({ view: v === "month" ? null : v, page: null })}
                aria-current={props.view === v ? "true" : undefined}
                className={cn("inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium", props.view === v ? "bg-surface text-fg shadow-[var(--shadow-card)]" : "text-muted hover:text-fg")}
              >
                <Icon className="size-3.5" /> {label}
              </Link>
            ))}
          </div>
          {props.view !== "list" && (
            <div className="flex items-center gap-1">
              <ButtonLink href={prevNext(-1)} variant="ghost" size="icon-sm" aria-label="Previous">
                <ChevronLeft />
              </ButtonLink>
              <ButtonLink href={href({ month: null, week: null })} variant="secondary" size="sm">
                Today
              </ButtonLink>
              <ButtonLink href={prevNext(1)} variant="ghost" size="icon-sm" aria-label="Next">
                <ChevronRight />
              </ButtonLink>
              <h2 className="ml-2 text-[15px] font-semibold">{title}</h2>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <FilterSelect label="Platform" value={props.filters.platform} onChange={(v) => router.push(href({ platform: v, page: null }))} options={platformList.map((p) => ({ id: p.id, label: p.name }))} />
          <FilterSelect label="Account" value={props.filters.account} onChange={(v) => router.push(href({ account: v, page: null }))} options={props.options.accounts} />
          {props.options.campaigns.length > 0 && <FilterSelect label="Campaign" value={props.filters.campaign} onChange={(v) => router.push(href({ campaign: v, page: null }))} options={props.options.campaigns} />}
          <FilterSelect label="Pillar" value={props.filters.pillar} onChange={(v) => router.push(href({ pillar: v, page: null }))} options={props.options.pillars} />
          <FilterSelect label="Status" value={props.filters.status} onChange={(v) => router.push(href({ status: v, page: null }))} options={CONTENT_STATUSES.map((s) => ({ id: s, label: STATUS_META[s].label }))} />
          {anyFilter && (
            <ButtonLink href={href({ platform: null, account: null, campaign: null, status: null, pillar: null, page: null })} variant="ghost" size="sm">
              <FilterX /> Clear
            </ButtonLink>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span>Times in {timeZoneLabel(props.timezone)}</span>
        <span className="flex flex-wrap gap-3">
          {(["idea", "draft", "review", "approved", "scheduled", "published", "failed"] as const).map((s) => (
            <span key={s} className="flex items-center gap-1.5">
              <span className="size-2 rounded-full" style={{ background: STATUS_META[s].color }} />
              {STATUS_META[s].label}
            </span>
          ))}
        </span>
      </div>

      {props.gap && props.view !== "list" && (
        <div className="flex flex-col gap-2 rounded-lg border border-warning/25 bg-warning-soft px-4 py-2.5 text-sm text-warning sm:flex-row sm:items-center">
          <AlertTriangle className="size-4 shrink-0" />
          <span className="flex-1">
            Nothing planned for {props.gap.days} days from {fmtDay(props.gap.from, { weekday: "short", day: "numeric", month: "short" })}. Gaps make it harder to stay visible.
          </span>
          {props.canCreate && (
            <Button size="sm" variant="secondary" onClick={() => setQuick(props.gap!.from)}>
              <Plus /> Plan a post
            </Button>
          )}
        </div>
      )}

      {props.view === "list" ? (
        <ListView {...props} href={href} />
      ) : (
        <Card className="overflow-hidden">
          <div className="grid grid-cols-7 border-b border-border bg-subtle/60 text-xs font-medium text-muted">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, i) => (
              <div key={d} className="px-2 py-2 text-center sm:text-left">
                <span className="sm:hidden">{d[0]}</span>
                <span className="hidden sm:inline">{props.view === "week" ? fmtDay(addDays(props.start, i), { weekday: "short", day: "numeric" }) : d}</span>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {Array.from({ length: props.view === "week" ? 7 : 42 }, (_, i) => {
              const key = addDays(props.start, i);
              const inMonth = props.view === "week" || key.startsWith(props.anchor);
              const dayItems = (byDay.get(key) ?? []).sort((a, b) => (a.localTime ?? "").localeCompare(b.localTime ?? ""));
              const past = key < props.today;
              const max = props.view === "week" ? 20 : 3;
              return (
                <div
                  key={key}
                  onDragOver={(e) => {
                    if (past) return;
                    e.preventDefault();
                    setDragOver(key);
                  }}
                  onDragLeave={() => setDragOver((d) => (d === key ? null : d))}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(null);
                    const id = e.dataTransfer.getData("text/plain");
                    if (id) onDrop(key, id);
                  }}
                  className={cn(
                    "group relative border-r border-b border-border p-1 sm:p-1.5 [&:nth-child(7n)]:border-r-0",
                    props.view === "week" ? "min-h-[380px]" : "min-h-[84px] sm:min-h-[118px]",
                    !inMonth && "bg-subtle/50",
                    dragOver === key && "bg-primary-soft",
                  )}
                >
                  <div className="mb-1 flex items-center justify-between">
                    <span
                      className={cn(
                        "flex size-6 items-center justify-center rounded-full text-xs tabular",
                        key === props.today ? "bg-primary font-semibold text-white" : inMonth ? "text-fg-2" : "text-faint",
                      )}
                    >
                      {Number(key.slice(8))}
                    </span>
                    {props.canCreate && !past && (
                      <button
                        type="button"
                        onClick={() => setQuick(key)}
                        className="hidden rounded p-0.5 text-faint opacity-0 group-hover:opacity-100 hover:bg-hover hover:text-fg focus:opacity-100 sm:block"
                        aria-label={`Plan a post on ${fmtDay(key, { day: "numeric", month: "long" })}`}
                      >
                        <Plus className="size-3.5" />
                      </button>
                    )}
                  </div>
                  <ul className="space-y-1">
                    {dayItems.slice(0, max).map((it) => (
                      <li key={it.id}>
                        <Link
                          href={`/app/studio/${it.id}`}
                          draggable={!["published", "publishing"].includes(it.status)}
                          onDragStart={(e) => e.dataTransfer.setData("text/plain", it.id)}
                          title={`${it.title} · ${statusMeta(it.status).label}${it.localTime ? ` · ${fmtTime(it.localTime)}` : ""}`}
                          className="flex items-center gap-1.5 rounded-md border border-border bg-surface px-1 py-0.5 text-[11px] shadow-[var(--shadow-card)] hover:border-border-strong sm:px-1.5 sm:py-1"
                          style={{ borderLeft: `3px solid ${statusMeta(it.status).color}` }}
                        >
                          {it.platform && <PlatformIcon platform={it.platform} size="sm" className="hidden size-4 text-[7px] sm:inline-flex" />}
                          {props.view === "week" ? (
                            <span className="hidden min-w-0 flex-1 text-fg sm:block">
                              {it.localTime && <span className="block text-[10px] text-muted">{fmtTime(it.localTime)}</span>}
                              <span className="line-clamp-2 leading-snug">{it.title}</span>
                            </span>
                          ) : (
                            <span className="hidden min-w-0 flex-1 truncate text-fg sm:block">{it.title}</span>
                          )}
                          <span className="size-1.5 rounded-full sm:hidden" style={{ background: statusMeta(it.status).color }} />
                        </Link>
                      </li>
                    ))}
                    {dayItems.length > max && (
                      <li>
                        <Link href={href({ view: "week", week: key })} className="px-1 text-[11px] font-medium text-muted hover:text-fg">
                          +{dayItems.length - max} more
                        </Link>
                      </li>
                    )}
                  </ul>
                </div>
              );
            })}
          </div>
          {props.items.length === 0 && (
            <p className="border-t border-border px-5 py-3 text-center text-sm text-muted">
              {anyFilter ? "No posts match these filters in this period." : "Nothing planned in this period. Click + on a day or create a post in the AI studio."}
            </p>
          )}
        </Card>
      )}

      {quick && <QuickCreate date={quick} timezone={props.timezone} options={props.options} onClose={() => setQuick(null)} />}
    </div>
  );
}

function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: Opt[] }) {
  return (
    <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={cn("h-8 w-auto min-w-28 text-[13px]", value && "border-primary text-primary")}>
      <option value="">{label}: All</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </Select>
  );
}

function ListView(props: Parameters<typeof CalendarView>[0] & { href: (p: Record<string, string | null>) => string }) {
  const pages = Math.ceil(props.total / props.pageSize);
  if (props.items.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={CalendarX2}
          title="No content found"
          description="Create a post in the AI studio or plan ideas from your strategy."
          action={props.canCreate && <ButtonLink href="/app/studio">Create post</ButtonLink>}
        />
      </Card>
    );
  }
  return (
    <Card className="overflow-hidden">
      <Table>
        <thead>
          <tr>
            <Th>Post</Th>
            <Th>Status</Th>
            <Th>Account</Th>
            <Th>Format</Th>
            <Th>Pillar</Th>
            <Th>Date</Th>
          </tr>
        </thead>
        <tbody>
          {props.items.map((i) => (
            <tr key={i.id} className="hover:bg-subtle/60">
              <Td className="max-w-[320px]">
                <Link href={`/app/studio/${i.id}`} className="block truncate font-medium text-fg hover:text-primary">
                  {i.title}
                </Link>
                {i.campaign && <span className="text-xs text-muted">{i.campaign}</span>}
              </Td>
              <Td>
                <StatusBadge status={i.status} />
              </Td>
              <Td>
                {i.platform ? (
                  <span className="flex items-center gap-2 whitespace-nowrap">
                    <PlatformIcon platform={i.platform} size="sm" /> <span className="max-w-40 truncate">{i.accountName}</span>
                  </span>
                ) : (
                  <span className="text-faint">—</span>
                )}
              </Td>
              <Td className="whitespace-nowrap">{FORMAT_LABELS[i.format as Format] ?? i.format}</Td>
              <Td>
                {i.pillar ? (
                  <span className="flex items-center gap-1.5 whitespace-nowrap">
                    <span className="size-2 rounded-full" style={{ background: i.pillar.color }} />
                    {i.pillar.name}
                  </span>
                ) : (
                  <span className="text-faint">—</span>
                )}
              </Td>
              <Td className="whitespace-nowrap tabular">{i.localTime ? `${fmtDay(i.localTime.slice(0, 10), { day: "numeric", month: "short" })}, ${fmtTime(i.localTime)}` : <span className="text-faint">Not planned</span>}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
      {pages > 1 && (
        <div className="flex items-center justify-between border-t border-border px-5 py-3 text-sm">
          <span className="text-muted">
            Page {props.page} of {pages} · {props.total} posts
          </span>
          <div className="flex gap-2">
            {props.page > 1 && <ButtonLink href={props.href({ page: String(props.page - 1) })} variant="secondary" size="sm">Previous</ButtonLink>}
            {props.page < pages && <ButtonLink href={props.href({ page: String(props.page + 1) })} variant="secondary" size="sm">Next</ButtonLink>}
          </div>
        </div>
      )}
    </Card>
  );
}

function QuickCreate({ date, timezone, options, onClose }: { date: string; timezone: string; options: { accounts: Opt[]; pillars: Opt[] }; onClose: () => void }) {
  const router = useRouter();
  const [accountId, setAccountId] = React.useState(options.accounts[0]?.id ?? "");
  const platform = options.accounts.find((a) => a.id === accountId)?.platform;
  const formats = platform ? platformList.find((p) => p.id === platform)!.formats : (["post"] as Format[]);
  const create = useAction(quickCreate, {
    onSuccess: () => {
      onClose();
      router.refresh();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Plan a post" description={`${fmtDay(date, { weekday: "long", day: "numeric", month: "long" })} · ${timezone.replace(/_/g, " ")}`}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            create.run({
              title: String(f.get("title")),
              socialAccountId: accountId || null,
              contentPillarId: (f.get("pillar") as string) || null,
              format: String(f.get("format")) as Format,
              plannedFor: zonedWallTimeToUtc(`${date}T${f.get("time") || "10:00"}`, timezone),
            });
          }}
        >
          <Field label="Idea" htmlFor="qtitle" error={create.fieldErrors.title}>
            <Input id="qtitle" name="title" placeholder="e.g. Behind the scenes of Saturday prep" autoFocus required />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Account" htmlFor="qacc">
              <Select id="qacc" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">Decide later</option>
                {options.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Format" htmlFor="qfmt">
              <Select id="qfmt" name="format">
                {formats.map((f) => (
                  <option key={f} value={f}>
                    {FORMAT_LABELS[f]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Pillar" htmlFor="qpillar">
              <Select id="qpillar" name="pillar">
                <option value="">None</option>
                {options.pillars.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Planned time" htmlFor="qtime">
              <Input id="qtime" name="time" type="time" defaultValue="10:00" />
            </Field>
          </div>
          <p className="text-xs text-muted">This adds an idea to the calendar. Open it in the AI studio to write and schedule it.</p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={create.pending}>
              Add idea
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
