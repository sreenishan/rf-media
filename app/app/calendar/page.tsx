import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { dayKey, zonedWallTimeToUtc, utcToZonedWallTime } from "@/lib/time";
import { PageHeader } from "@/components/ui/misc";
import { ButtonLink } from "@/components/ui/button";
import { WandSparkles } from "lucide-react";
import { CalendarView, type CalItem } from "./calendar";

export const metadata = { title: "Calendar" };

type SP = { view?: string; month?: string; week?: string; platform?: string; account?: string; campaign?: string; status?: string; pillar?: string; page?: string };

function addDays(key: string, n: number) {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export default async function CalendarPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requireWorkspace();
  const sp = await searchParams;
  const tz = ctx.workspace.timezone;
  const view = sp.view === "week" || sp.view === "list" ? sp.view : "month";
  const today = dayKey(new Date(), tz);

  // Visible range in workspace-local days.
  let start: string;
  let end: string;
  let anchor: string;
  if (view === "week") {
    const base = sp.week && /^\d{4}-\d{2}-\d{2}$/.test(sp.week) ? sp.week : today;
    const dow = (new Date(`${base}T12:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
    start = addDays(base, -dow);
    end = addDays(start, 7);
    anchor = start;
  } else {
    const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : today.slice(0, 7);
    const first = `${month}-01`;
    const dow = (new Date(`${first}T12:00:00Z`).getUTCDay() + 6) % 7;
    start = addDays(first, -dow);
    end = addDays(start, 42);
    anchor = month;
  }

  const filters = {
    workspaceId: ctx.workspace.id,
    ...(sp.account && { socialAccountId: sp.account }),
    ...(sp.campaign && { campaignId: sp.campaign }),
    ...(sp.pillar && { contentPillarId: sp.pillar }),
    ...(sp.status && { status: sp.status }),
    ...(sp.platform && { socialAccount: { platform: sp.platform } }),
  };
  const page = Math.max(1, Number(sp.page) || 1);
  const PAGE = 50;

  const [items, total, accounts, campaigns, pillars] = await Promise.all([
    db.contentItem.findMany({
      where:
        view === "list"
          ? { ...filters, ...(sp.status ? {} : { status: { not: "cancelled" } }) }
          : { ...filters, scheduledAt: { gte: zonedWallTimeToUtc(`${start}T00:00`, tz), lt: zonedWallTimeToUtc(`${end}T00:00`, tz) }, ...(sp.status ? {} : { status: { not: "cancelled" } }) },
      include: { socialAccount: { select: { platform: true, displayName: true, isDemo: true } }, pillar: { select: { name: true, color: true } }, campaign: { select: { name: true } } },
      orderBy: view === "list" ? [{ scheduledAt: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }] : { scheduledAt: "asc" },
      ...(view === "list" && { take: PAGE, skip: (page - 1) * PAGE }),
    }),
    view === "list" ? db.contentItem.count({ where: { ...filters, ...(sp.status ? {} : { status: { not: "cancelled" } }) } }) : Promise.resolve(0),
    db.socialAccount.findMany({ where: { workspaceId: ctx.workspace.id, connectionStatus: { not: "disconnected" } }, select: { id: true, platform: true, displayName: true } }),
    db.campaign.findMany({ where: { workspaceId: ctx.workspace.id }, select: { id: true, name: true } }),
    db.contentPillar.findMany({ where: { workspaceId: ctx.workspace.id, active: true }, select: { id: true, name: true } }),
  ]);

  // Gap detection: upcoming 14 days with no planned or scheduled posts.
  const upcoming = await db.contentItem.findMany({
    where: { workspaceId: ctx.workspace.id, status: { in: ["idea", "draft", "review", "approved", "scheduled"] }, scheduledAt: { gte: new Date(), lt: new Date(Date.now() + 14 * 86400_000) } },
    select: { scheduledAt: true },
  });
  const plannedDays = new Set(upcoming.map((u) => dayKey(u.scheduledAt!, tz)));
  let gap: { from: string; days: number } | null = null;
  let run = 0;
  for (let i = 0; i < 14; i++) {
    const k = addDays(today, i);
    if (plannedDays.has(k)) run = 0;
    else if (++run >= 4 && !gap) gap = { from: addDays(k, -3), days: 4 };
    else if (gap && run > 4) gap.days = run;
  }

  const cal: CalItem[] = items.map((i) => ({
    id: i.id,
    title: i.title || i.hook || "Untitled post",
    status: i.status,
    format: i.format,
    platform: i.socialAccount?.platform ?? null,
    accountName: i.socialAccount?.displayName ?? null,
    pillar: i.pillar ? { name: i.pillar.name, color: i.pillar.color } : null,
    campaign: i.campaign?.name ?? null,
    scheduledAt: i.scheduledAt?.toISOString() ?? null,
    localTime: i.scheduledAt ? utcToZonedWallTime(i.scheduledAt, tz) : null,
    publishMode: i.publishMode,
  }));

  return (
    <>
      <PageHeader
        title="Content calendar"
        description={
          <>
            Plan, review and reschedule everything in one place.
            {view !== "list" && <span className="hidden pointer-fine:inline"> Drag a post to another day to move it.</span>}
          </>
        }
        actions={
          <ButtonLink href="/app/studio">
            <WandSparkles /> Create post
          </ButtonLink>
        }
      />
      <CalendarView
        view={view}
        anchor={anchor}
        start={start}
        today={today}
        timezone={tz}
        items={cal}
        total={total}
        page={page}
        pageSize={PAGE}
        gap={gap}
        canCreate={ctx.can("content.create")}
        canPublish={ctx.can("content.publish")}
        filters={{ platform: sp.platform ?? "", account: sp.account ?? "", campaign: sp.campaign ?? "", status: sp.status ?? "", pillar: sp.pillar ?? "" }}
        options={{
          accounts: accounts.map((a) => ({ id: a.id, label: a.displayName, platform: a.platform })),
          campaigns: campaigns.map((c) => ({ id: c.id, label: c.name })),
          pillars: pillars.map((p) => ({ id: p.id, label: p.name })),
        }}
      />
    </>
  );
}
