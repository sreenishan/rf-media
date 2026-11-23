"use client";

import * as React from "react";
import { NavLink as Link, useNavigate } from "@/components/nav-progress";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, CalendarRange, ChevronLeft, ChevronRight, List, Plus, AlertTriangle, Filter, FilterX, CalendarX2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button, ButtonLink } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Select, Field, Input } from "@/components/ui/input";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { EmptyState, Table, Td, Th } from "@/components/ui/misc";
import { PlatformIcon, StatusBadge } from "@/components/domain";
import { LocalTimeTag } from "@/components/local-time-tag";
import { useAction } from "@/components/use-action";
import { CONTENT_STATUSES, STATUS_META, statusMeta } from "@/lib/content";
import { FORMAT_LABELS, platformList, type Format } from "@/lib/platforms";
import { cn } from "@/lib/utils";
import { quickCreate, scheduleContent, setPlannedDate } from "../content/actions";
import { dropTarget, plannedTime, type ItemTimes } from "./calendar-time";

/** A post on the calendar. Its times (ItemTimes) are on the workspace's clock and in its own zone. */
export type CalItem = ItemTimes & {
  id: string;
  title: string;
  status: string;
  format: string;
  platform: string | null;
  accountName: string | null;
  pillar: { name: string; color: string } | null;
  campaign: string | null;
  scheduledAt: string | null;
  /** The post's zone (postZone): its account's own zone, or the workspace's. */
  timeZone: string;
  publishMode: string;
};

/** A filter or form option. Accounts carry the zone their posts use. */
type Opt = { id: string; label: string; platform?: string; timeZone?: string };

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
  /** "Asia/Kolkata (GMT+5:30)": the workspace's zone with the offsets in force in the period shown. */
  zoneLabel: string;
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
  const navigate = useNavigate();
  const pathname = usePathname();
  const params = useSearchParams();
  const [quick, setQuick] = React.useState<string | null>(null);
  const [dragOver, setDragOver] = React.useState<string | null>(null);
  // The post being moved by drag-and-drop. Only shown while a save is pending, so it never needs clearing.
  const [moving, setMoving] = React.useState<{ id: string; day: string } | null>(null);
  const activeCount = Object.values(props.filters).filter(Boolean).length;
  const [filtersOpen, setFiltersOpen] = React.useState(activeCount > 0);

  const href = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) (v ? p.set(k, v) : p.delete(k));
    return `${pathname}?${p.toString()}`;
  };

  const reschedule = useAction(scheduleContent, { success: "Rescheduled." });
  const plan = useAction(setPlannedDate);

  const onDrop = async (dayKeyTarget: string, id: string) => {
    const item = props.items.find((i) => i.id === id);
    if (!item || item.localTime?.slice(0, 10) === dayKeyTarget) return;
    if (["published", "publishing"].includes(item.status)) return toast.error("Published posts can't be moved.");
    // The post moves by whole days in its own zone and keeps the local time its audience sees.
    const { at: when, day } = dropTarget(item, dayKeyTarget, props.timezone);
    if (item.status === "scheduled") {
      if (!props.canPublish) return toast.error("Your role can't reschedule posts.");
      setMoving({ id, day });
      await reschedule.run({ id, scheduledAt: when });
    } else {
      setMoving({ id, day });
      await plan.run({ id, date: when });
    }
  };
  const busy = reschedule.pending || plan.pending;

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
  for (const i of props.items) {
    if (!i.localTime) continue;
    // While a reschedule is in flight, show the moving chip in its target cell; it falls back if the action fails.
    const k = reschedule.pending && moving?.id === i.id ? moving.day : i.localTime.slice(0, 10);
    byDay.set(k, [...(byDay.get(k) ?? []), i]);
  }
  const anyFilter = activeCount > 0;
  const clearHref = href({ platform: null, account: null, campaign: null, status: null, pillar: null, page: null });
  const isWeek = props.view === "week";

  return (
    <div className="space-y-4">
      {/* Toolbar: navigation + view on one row, filters on a quiet second row. */}
      <div className="rounded-[24px] bg-surface clay shadow-[var(--shadow-card)]">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          {props.view !== "list" ? (
            <div className="flex items-center gap-2">
              <div className="flex h-9 items-stretch rounded-2xl border border-border">
                <ButtonLink href={prevNext(-1)} variant="ghost" size="icon-sm" className="h-full w-9 rounded-r-none" aria-label={`Previous ${props.view}`}>
                  <ChevronLeft />
                </ButtonLink>
                <ButtonLink href={href({ month: null, week: null })} variant="ghost" size="sm" className="h-full rounded-none border-x border-border">
                  Today
                </ButtonLink>
                <ButtonLink href={prevNext(1)} variant="ghost" size="icon-sm" className="h-full w-9 rounded-l-none" aria-label={`Next ${props.view}`}>
                  <ChevronRight />
                </ButtonLink>
              </div>
              <h2 className="ml-1 text-[17px] font-semibold tracking-tight">{title}</h2>
            </div>
          ) : (
            <h2 className="text-[17px] font-semibold tracking-tight">All content</h2>
          )}
          <div className="flex items-center gap-3">
          <span className="hidden text-xs text-muted sm:inline">Times in {props.zoneLabel}</span>
          <div role="group" aria-label="View" className="inline-flex items-center gap-0.5 rounded-2xl border border-border bg-subtle p-0.5">
            {([["month", CalendarDays, "Month"], ["week", CalendarRange, "Week"], ["list", List, "List"]] as const).map(([v, Icon, label]) => (
              <Link
                key={v}
                href={href({ view: v === "month" ? null : v, page: null })}
                aria-current={props.view === v ? "true" : undefined}
                className={cn("inline-flex h-[30px] items-center gap-1.5 rounded-md px-3 text-[13px] font-medium", props.view === v ? "bg-surface text-fg shadow-[var(--shadow-card)]" : "text-muted hover:text-fg")}
              >
                <Icon className="size-3.5" /> {label}
              </Link>
            ))}
          </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-border bg-subtle/50 px-4 py-2.5">
          {/* Phones: filters collapse behind a toggle so the calendar stays above the fold. */}
          <Button variant="secondary" size="sm" className="sm:hidden" aria-expanded={filtersOpen} aria-controls="cal-filters" onClick={() => setFiltersOpen((o) => !o)}>
            <Filter /> Filters
            {activeCount > 0 && <Badge tone="primary">{activeCount}</Badge>}
          </Button>
          <span className="ml-auto text-xs text-muted sm:hidden">Times in {props.zoneLabel}</span>
          <span className="mr-1 hidden items-center gap-1.5 text-xs font-medium text-muted sm:flex">
            <Filter className="size-3.5" /> Filter
          </span>
          <div id="cal-filters" className={cn("grid w-full grid-cols-2 gap-2 sm:contents", !filtersOpen && "max-sm:hidden")}>
            <FilterSelect label="Platform" value={props.filters.platform} pending={navigate.pending} onChange={(v) => navigate.push(href({ platform: v, page: null }))} options={platformList.map((p) => ({ id: p.id, label: p.name }))} />
            <FilterSelect label="Account" value={props.filters.account} pending={navigate.pending} onChange={(v) => navigate.push(href({ account: v, page: null }))} options={props.options.accounts} />
            {props.options.campaigns.length > 0 && <FilterSelect label="Campaign" value={props.filters.campaign} pending={navigate.pending} onChange={(v) => navigate.push(href({ campaign: v, page: null }))} options={props.options.campaigns} />}
            <FilterSelect label="Pillar" value={props.filters.pillar} pending={navigate.pending} onChange={(v) => navigate.push(href({ pillar: v, page: null }))} options={props.options.pillars} />
            <FilterSelect label="Status" value={props.filters.status} pending={navigate.pending} onChange={(v) => navigate.push(href({ status: v, page: null }))} options={CONTENT_STATUSES.map((s) => ({ id: s, label: STATUS_META[s].label }))} />
            {anyFilter && (
              <ButtonLink href={clearHref} variant="ghost" size="sm" className="col-span-2">
                <FilterX /> Clear
              </ButtonLink>
            )}
          </div>
        </div>
      </div>

      {props.gap && props.view !== "list" && (
        <div className="flex flex-wrap items-center gap-3 rounded-[24px] bg-surface clay px-4 py-3 text-[13px] shadow-[var(--shadow-card)]">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-warning-soft text-warning">
            <AlertTriangle className="size-3.5" />
          </span>
          <span className="min-w-[12rem] flex-1 text-fg-2">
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
          {props.items.length === 0 && (
            <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2.5 text-[13px] text-fg-2">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-subtle text-muted">
                {anyFilter ? <FilterX className="size-3.5" /> : <CalendarX2 className="size-3.5" />}
              </span>
              <span className="min-w-[12rem] flex-1">{anyFilter ? "No posts match these filters in this period." : "Nothing planned in this period."}</span>
              {anyFilter ? (
                <ButtonLink href={clearHref} variant="secondary" size="sm">
                  Clear filters
                </ButtonLink>
              ) : (
                props.canCreate && (
                  <ButtonLink href="/app/studio" variant="secondary" size="sm">
                    Create post
                  </ButtonLink>
                )
              )}
            </div>
          )}
          <div className={cn("grid grid-cols-7 border-b border-border bg-subtle/60 text-xs font-medium text-muted", isWeek && "max-sm:hidden")}>
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, i) => (
              <div key={d} className={cn("px-2 py-2 text-center sm:text-left", isWeek && addDays(props.start, i) === props.today && "font-semibold text-primary")}>
                <span className="sm:hidden">{d[0]}</span>
                <span className="hidden sm:inline">{isWeek ? fmtDay(addDays(props.start, i), { weekday: "short", day: "numeric" }) : d}</span>
              </div>
            ))}
          </div>
          {/* Phones: week view stacks into a day-by-day agenda; month view shows status dots and opens the week on tap. */}
          <div className={cn("grid", isWeek ? "grid-cols-1 sm:grid-cols-7" : "grid-cols-7")}>
            {Array.from({ length: isWeek ? 7 : 42 }, (_, i) => {
              const key = addDays(props.start, i);
              const inMonth = isWeek || key.startsWith(props.anchor);
              const dayItems = (byDay.get(key) ?? []).sort((a, b) => (a.localTime ?? "").localeCompare(b.localTime ?? ""));
              const past = key < props.today;
              const max = isWeek ? 20 : 3;
              const landing = reschedule.pending && moving?.day === key;
              return (
                <div
                  key={key}
                  aria-busy={landing || undefined}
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
                    "group relative border-r border-b border-border [&:nth-child(7n)]:border-r-0",
                    isWeek ? "flex gap-3 px-3 py-2.5 max-sm:border-r-0 sm:block sm:min-h-[380px] sm:p-1.5" : "min-h-[60px] p-1 sm:min-h-[118px] sm:p-1.5",
                    !inMonth && "bg-subtle/50",
                    landing && "bg-primary-soft/60",
                    dragOver === key && "bg-primary-soft",
                  )}
                >
                  {isWeek && (
                    <div className="w-11 shrink-0 pt-0.5 sm:hidden">
                      <span className="block text-xs text-muted">{fmtDay(key, { weekday: "short" })}</span>
                      <span className={cn("block text-base font-semibold tabular", key === props.today ? "text-primary" : "text-fg")}>{Number(key.slice(8))}</span>
                    </div>
                  )}
                  <div className={cn("mb-1 flex items-center justify-between", isWeek && "max-sm:hidden")}>
                    <span
                      className={cn(
                        "flex size-6 items-center justify-center rounded-full text-xs tabular",
                        isWeek && "sm:invisible",
                        key === props.today ? "bg-primary font-semibold text-primary-fg" : inMonth ? "text-fg-2" : "text-faint",
                      )}
                    >
                      {Number(key.slice(8))}
                    </span>
                    {props.canCreate && !past && (
                      <button
                        type="button"
                        onClick={() => setQuick(key)}
                        className="hidden size-6 items-center justify-center rounded-md text-faint hover:bg-hover hover:text-fg sm:flex pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100"
                        aria-label={`Plan a post on ${fmtDay(key, { day: "numeric", month: "long" })}`}
                      >
                        <Plus className="size-3.5" />
                      </button>
                    )}
                  </div>
                  {!isWeek && dayItems.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 sm:hidden" aria-hidden>
                      {dayItems.slice(0, 3).map((it) => (
                        it.status === "idea" ? (
                          <span key={it.id} className="size-2 rounded-full border border-dashed" style={{ borderColor: statusMeta(it.status).color }} />
                        ) : (
                          <span key={it.id} className="size-2 rounded-full" style={{ background: statusMeta(it.status).color }} />
                        )
                      ))}
                      {dayItems.length > 3 && <span className="text-[10px] text-muted">+{dayItems.length - 3}</span>}
                    </div>
                  )}
                  <div className={cn(isWeek ? "min-w-0 flex-1" : "hidden sm:block")}>
                    <ul className="space-y-1">
                      {dayItems.slice(0, max).map((it) => {
                        const isMoving = reschedule.pending && moving?.id === it.id;
                        const idea = it.status === "idea";
                        return (
                          <li key={it.id}>
                            <Link
                              href={`/app/studio/${it.id}`}
                              draggable={!["published", "publishing"].includes(it.status)}
                              onDragStart={(e) => e.dataTransfer.setData("text/plain", it.id)}
                              title={`${it.title} · ${statusMeta(it.status).label}${it.localTime ? ` · ${fmtTime(it.localTime)}${it.localTag ? ` (${it.localTag})` : ""}` : ""}`}
                              className={cn(
                                "flex items-start gap-1.5 rounded-md border border-border px-1 py-0.5 text-[11px] transition-colors hover:border-border-strong hover:bg-subtle sm:px-1.5 sm:py-1",
                                // Unwritten ideas read as placeholders, not finished posts.
                                idea ? "border-dashed bg-transparent text-fg-2" : "bg-surface shadow-[var(--shadow-card)]",
                                isWeek && "max-sm:px-2 max-sm:py-1.5",
                                isMoving && "pointer-events-none opacity-60",
                              )}
                              style={{ borderLeft: `3px solid ${statusMeta(it.status).color}` }}
                            >
                              {isMoving ? (
                                <Loader2 className="mt-px size-3 shrink-0 animate-spin text-muted" aria-hidden />
                              ) : (
                                it.platform && <PlatformIcon platform={it.platform} size="sm" className={cn("mt-px size-4 text-[7px]", !isWeek && "hidden sm:inline-flex")} />
                              )}
                              {isWeek ? (
                                <span className={cn("min-w-0 flex-1", idea ? "text-fg-2" : "text-fg")}>
                                  <span className="block text-[11px] text-muted">
                                    {it.localTime && `${fmtTime(it.localTime)} · `}
                                    {statusMeta(it.status).label}
                                  </span>
                                  {/* A post whose account is in another zone also shows the time its audience sees. */}
                                  <LocalTimeTag tag={it.localTag} className="flex text-[11px] text-muted" />
                                  <span className="line-clamp-2 text-xs leading-snug">{it.title}</span>
                                </span>
                              ) : (
                                <>
                                  <span className={cn("hidden min-w-0 flex-1 sm:line-clamp-2 sm:leading-snug", idea ? "text-fg-2" : "text-fg")}>{it.title}</span>
                                  <span className="sr-only">
                                    , {statusMeta(it.status).label}
                                    {it.localTime ? `, ${fmtTime(it.localTime)}${it.localTag ? ` (${it.localTag})` : ""}` : ""}
                                  </span>
                                </>
                              )}
                            </Link>
                          </li>
                        );
                      })}
                      {dayItems.length > max && (
                        <li>
                          <Link href={href({ view: "week", week: key })} className="px-1 text-[11px] font-medium text-muted hover:text-fg">
                            +{dayItems.length - max} more
                          </Link>
                        </li>
                      )}
                    </ul>
                    {isWeek && dayItems.length === 0 && <p className="pt-1.5 text-xs text-muted sm:hidden">Nothing planned</p>}
                  </div>
                  {isWeek && props.canCreate && !past && (
                    <Button variant="ghost" size="sm" className="shrink-0 sm:hidden" onClick={() => setQuick(key)} aria-label={`Plan a post on ${fmtDay(key, { day: "numeric", month: "long" })}`}>
                      <Plus /> Plan
                    </Button>
                  )}
                  {!isWeek && (
                    <Link
                      href={href({ view: "week", week: key })}
                      className="absolute inset-0 focus-visible:outline-offset-[-2px] sm:hidden"
                      aria-label={`${fmtDay(key, { weekday: "long", day: "numeric", month: "long" })}, ${dayItems.length === 0 ? "no posts" : dayItems.length === 1 ? "1 post" : `${dayItems.length} posts`}`}
                    />
                  )}
                </div>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 border-t border-border bg-subtle/40 px-4 py-2.5 text-xs text-muted">
            {(["idea", "draft", "review", "approved", "scheduled", "published", "failed"] as const).map((st) => (
              <span key={st} className="flex items-center gap-1.5">
                {st === "idea" ? (
                  <span className="h-2.5 w-3.5 rounded-[3px] border border-dashed" style={{ borderColor: STATUS_META[st].color }} />
                ) : (
                  <span className="size-2 rounded-full" style={{ background: STATUS_META[st].color }} />
                )}
                {STATUS_META[st].label}
              </span>
            ))}
          </div>
        </Card>
      )}

      {quick && <QuickCreate date={quick} timezone={props.timezone} options={props.options} onClose={() => setQuick(null)} />}
    </div>
  );
}

function FilterSelect({ label, value, onChange, options, pending }: { label: string; value: string; onChange: (v: string) => void; options: Opt[]; pending?: boolean }) {
  return (
    <Select
      aria-label={label}
      aria-busy={pending || undefined}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn("h-9 w-full min-w-32 bg-surface text-[13px] sm:w-auto sm:min-w-28", value && "border-primary bg-primary-soft/50 text-primary", pending && "opacity-70")}
    >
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
          description="Create a post, or find ideas in What to post."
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
            <Th className="max-sm:pr-5">Post</Th>
            <Th className="hidden sm:table-cell">Status</Th>
            <Th className="hidden md:table-cell">Account</Th>
            <Th className="hidden md:table-cell">Format</Th>
            <Th className="hidden md:table-cell">Pillar</Th>
            <Th className="hidden sm:table-cell">Date</Th>
          </tr>
        </thead>
        <tbody>
          {props.items.map((i) => {
            const when = i.localTime ? `${fmtDay(i.localTime.slice(0, 10), { day: "numeric", month: "short" })}, ${fmtTime(i.localTime)}` : null;
            return (
              <tr key={i.id} className="hover:bg-subtle/60">
                <Td className="max-sm:pr-5 sm:max-w-[320px]">
                  <Link href={`/app/studio/${i.id}`} className="block font-medium text-fg hover:text-primary max-sm:line-clamp-2 sm:truncate">
                    {i.title}
                  </Link>
                  {i.campaign && <span className="block text-xs text-muted">{i.campaign}</span>}
                  {/* Narrow screens: the hidden columns' key facts move under the title. */}
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted md:hidden">
                    <span className="sm:hidden">
                      <StatusBadge status={i.status} />
                    </span>
                    {i.platform && (
                      <span className="flex min-w-0 items-center gap-1.5">
                        <PlatformIcon platform={i.platform} size="sm" />
                        <span className="max-w-[10rem] truncate">{i.accountName}</span>
                      </span>
                    )}
                    <span className="tabular sm:hidden">{when ?? "Not planned"}</span>
                    <LocalTimeTag tag={i.localTag} className="sm:hidden" />
                  </div>
                </Td>
                <Td className="hidden sm:table-cell">
                  <StatusBadge status={i.status} />
                </Td>
                <Td className="hidden md:table-cell">
                  {i.platform ? (
                    <span className="flex items-center gap-2 whitespace-nowrap">
                      <PlatformIcon platform={i.platform} size="sm" /> <span className="max-w-40 truncate">{i.accountName}</span>
                    </span>
                  ) : (
                    <span className="text-faint">—</span>
                  )}
                </Td>
                <Td className="hidden whitespace-nowrap md:table-cell">{FORMAT_LABELS[i.format as Format] ?? i.format}</Td>
                <Td className="hidden md:table-cell">
                  {i.pillar ? (
                    <span className="flex items-center gap-1.5 whitespace-nowrap">
                      <span className="size-2 rounded-full" style={{ background: i.pillar.color }} />
                      {i.pillar.name}
                    </span>
                  ) : (
                    <span className="text-faint">—</span>
                  )}
                </Td>
                <Td className="hidden whitespace-nowrap tabular sm:table-cell">
                  {when ?? <span className="text-faint">Not planned</span>}
                  <LocalTimeTag tag={i.localTag} className="flex text-xs text-muted" />
                </Td>
              </tr>
            );
          })}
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
  const [accountId, setAccountId] = React.useState(options.accounts[0]?.id ?? "");
  const [time, setTime] = React.useState("10:00");
  const account = options.accounts.find((a) => a.id === accountId);
  const platform = account?.platform;
  const formats = platform ? platformList.find((p) => p.id === platform)!.formats : (["post"] as Format[]);
  // The time is the chosen account's local time, as Studio will show it ("Decide later": the workspace's).
  const planned = plannedTime(date, time, account, timezone);
  const create = useAction(quickCreate, {
    onSuccess: () => {
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Plan a post" description={fmtDay(date, { weekday: "long", day: "numeric", month: "long" })}>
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
              plannedFor: planned.at,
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
            <Field label="Planned time" htmlFor="qtime" hint={planned.hint}>
              <Input id="qtime" name="time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </Field>
          </div>
          <p className="text-xs text-muted">This adds an idea to the calendar. Open it to write the post and schedule it.</p>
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
