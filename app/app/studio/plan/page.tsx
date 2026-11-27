import Link from "next/link";
import { ArrowLeft, ArrowRight, CalendarRange } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { stringList } from "@/lib/json";
import { aiLimit, aiReservedForPlans, getEntitlements, usageThisMonth } from "@/lib/billing/entitlements";
import { bestTimeFor } from "@/lib/analytics/queries";
import { addDays } from "@/lib/content-plan";
import { dayKey } from "@/lib/time";
import { Card, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { PlanForm } from "./plan-form";

export const metadata = { title: "Plan many posts" };
export const maxDuration = 60;

export default async function ContentPlansPage() {
  const ctx = await requireWorkspace("content.create");
  const ws = ctx.workspace.id;
  const tz = ctx.workspace.timezone;
  const [accounts, pillars, campaigns, brand, ent, used, reserved, plans] = await Promise.all([
    db.socialAccount.findMany({ where: { workspaceId: ws, connectionStatus: { not: "disconnected" } }, orderBy: { createdAt: "asc" } }),
    db.contentPillar.findMany({ where: { workspaceId: ws, active: true }, orderBy: { createdAt: "asc" }, select: { id: true, name: true } }),
    db.campaign.findMany({ where: { workspaceId: ws, status: { in: ["planned", "active"] } }, orderBy: { createdAt: "desc" }, select: { id: true, name: true } }),
    db.brandProfile.findUnique({ where: { workspaceId: ws } }),
    getEntitlements(ws),
    usageThisMonth(ws, "ai_generation"),
    aiReservedForPlans(ws),
    db.contentPlan.findMany({ where: { workspaceId: ws }, orderBy: { createdAt: "desc" }, take: 10 }),
  ]);
  const best = accounts.length ? await bestTimeFor(ws, { accountIds: accounts.map((a) => a.id), timeZone: tz }) : null;
  const counts = plans.length
    ? await db.contentItem.groupBy({ by: ["contentPlanId", "status"], where: { contentPlanId: { in: plans.map((p) => p.id) } }, _count: true })
    : [];
  const today = dayKey(new Date(), tz);
  const automatic = ctx.workspace.automationMode === "automatic" && !ctx.workspace.requireApproval;
  const languages = stringList(brand?.languages);

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href="/app/create" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-fg">
            <ArrowLeft className="size-3.5" /> Create
          </Link>
        }
        title="Plan many posts"
        description={
          automatic
            ? "Plan 7, 15 or 30 days of posts at once. Fully automatic mode is on: the AI picks distinct topics, writes each post, makes its photo or video and schedules it on your calendar, with nothing to approve."
            : "Plan 7, 15 or 30 days of posts at once. The AI picks distinct topics, writes a full draft for each, and places them on your calendar. You review, then send for approval or schedule."
        }
      />
      {plans.length > 0 && (
        <Card className="mb-6">
          <CardHeader title="Your plans" />
          <ul className="divide-y divide-border border-t border-border">
            {plans.map((p) => {
              const rows = counts.filter((c) => c.contentPlanId === p.id);
              const total = rows.reduce((s, r) => s + r._count, 0);
              const waiting = rows.find((r) => r.status === "idea")?._count ?? 0;
              return (
                <li key={p.id}>
                  <Link href={`/app/studio/plan/${p.id}`} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm hover:bg-subtle">
                    <CalendarRange className="size-4 text-muted" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-fg">{p.name}</span>
                      <span className="block text-xs text-muted">
                        {p.days} days from {p.startDate} · {total} post{total === 1 ? "" : "s"}
                        {waiting ? ` · ${waiting} not drafted yet` : ""}
                      </span>
                    </span>
                    <ArrowRight className="size-4 text-muted" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      <PlanForm
        accounts={accounts.map((a) => ({ id: a.id, platform: a.platform, name: a.displayName, isDemo: a.isDemo }))}
        pillars={pillars}
        campaigns={campaigns}
        defaults={{ tone: brand?.tone ?? "friendly", language: languages[0] ?? "English", startDate: addDays(today, 1), minDate: today }}
        // Generations set aside for drafts other plans are still writing aren't free for a new plan.
        ai={{ used: used + reserved, limit: aiLimit(ent.plan) }}
        bestTimesKnown={best?.status === "ok"}
        automatic={automatic}
      />
    </>
  );
}
