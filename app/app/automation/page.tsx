import Link from "next/link";
import { CalendarRange, CirclePause, CirclePlay } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { formatInZone } from "@/lib/time";
import { addDays } from "@/lib/content-plan";
import { CONTINUE_DAYS_BEFORE_END } from "@/lib/automation";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { AutoContinueSwitch, ModeChooser, PublishingControls } from "./client";

export const metadata = { title: "Auto-posting" };

const AUTOMATION_AUDIT: Record<string, string> = {
  "automation.mode_automatic": "Turned on fully automatic mode",
  "automation.mode_approval": "Switched to approval mode",
  "automation.publishing_paused": "Paused publishing",
  "automation.publishing_resumed": "Resumed publishing",
  "automation.stopped_all": "Stopped all scheduled publishing",
  "content_plan.continued": "Planned the next period automatically",
  "content_plan.auto_started": "Started a content plan automatically",
  "content_plan.auto_continue_on": "Turned on auto-continue for a plan",
  "content_plan.auto_continue_off": "Turned off auto-continue for a plan",
};

export default async function AutomationPage() {
  const ctx = await requireWorkspace("content.create");
  const ws = ctx.workspace;
  const tz = ws.timezone;
  const now = new Date();
  const [workspace, scheduledCount, nextWeek, plans, log] = await Promise.all([
    db.workspace.findUniqueOrThrow({ where: { id: ws.id }, select: { automationMode: true, automaticConsentAt: true, automaticConsentById: true, publishingPausedAt: true, publishingPausedById: true, requireApproval: true } }),
    db.contentItem.count({ where: { workspaceId: ws.id, status: "scheduled", scheduledAt: { gt: now } } }),
    db.contentItem.count({ where: { workspaceId: ws.id, status: "scheduled", scheduledAt: { gt: now, lt: new Date(now.getTime() + 7 * 86400_000) } } }),
    db.contentPlan.findMany({ where: { workspaceId: ws.id, nextPlanId: null }, orderBy: { createdAt: "desc" }, take: 10 }),
    db.auditLog.findMany({ where: { workspaceId: ws.id, action: { in: Object.keys(AUTOMATION_AUDIT) } }, orderBy: { createdAt: "desc" }, take: 8 }),
  ]);
  const userIds = [workspace.automaticConsentById, workspace.publishingPausedById, ...log.map((l) => l.actorUserId)].filter((x): x is string => !!x);
  const users = userIds.length ? await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
  const nameOf = (id: string | null) => (id ? (users.find((u) => u.id === id)?.name ?? "A former member") : "Automation");
  const paused = !!workspace.publishingPausedAt;
  const mode = workspace.automationMode === "automatic" ? "automatic" : "approval";

  return (
    <>
      <PageHeader
        title="Auto-posting"
        description="Control what happens without you: whether automation can schedule posts, plans that continue themselves, and an off switch for all publishing."
      />

      <Card className="mb-6">
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              {paused ? <CirclePause className="size-5 text-warning" /> : <CirclePlay className="size-5 text-success" />}
              Publishing is {paused ? "paused" : "on"}
            </span>
          }
          description={
            paused
              ? `Paused by ${nameOf(workspace.publishingPausedById)} on ${formatInZone(workspace.publishingPausedAt!, tz)}. Nothing is published until someone resumes.`
              : `${scheduledCount} post${scheduledCount === 1 ? "" : "s"} scheduled, ${nextWeek} in the next 7 days. Published only at their scheduled times, and only after the platform confirms.`
          }
        />
        <CardBody>
          <PublishingControls paused={paused} scheduledCount={scheduledCount} canPublish={ctx.can("content.publish")} />
        </CardBody>
      </Card>

      <Card className="mb-6">
        <CardHeader
          title="Automation mode"
          description="Applies to content plan posts. Posts you write one at a time always follow your normal workflow."
        />
        <CardBody>
          <ModeChooser mode={mode} requireApproval={workspace.requireApproval} canEdit={ctx.can("workspace.manage")} />
          {mode === "automatic" && workspace.automaticConsentAt && (
            <p className="mt-3 text-xs text-muted">
              Turned on by {nameOf(workspace.automaticConsentById)} on {formatInZone(workspace.automaticConsentAt, tz)} after confirming posts may be published without review.
            </p>
          )}
        </CardBody>
      </Card>

      <Card className="mb-6">
        <CardHeader
          title="Plans that continue automatically"
          description={`When a plan is set to continue, the next period is created with the same settings ${CONTINUE_DAYS_BEFORE_END} days before it ends, and its drafts are handled by the mode above.`}
        />
        {plans.length === 0 ? (
          <EmptyState icon={CalendarRange} title="No content plans yet" description="Create a 7, 15 or 30-day plan, then turn on auto-continue here or on the plan." action={<ButtonLink href="/app/studio/plan">Create a plan</ButtonLink>} />
        ) : (
          <ul className="divide-y divide-border border-t border-border">
            {plans.map((p) => {
              const nextStart = addDays(p.startDate, p.days);
              const createOn = addDays(nextStart, -CONTINUE_DAYS_BEFORE_END);
              return (
                <li key={p.id} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
                  <span className="min-w-0 flex-1 basis-60">
                    <Link href={`/app/studio/plan/${p.id}`} className="block text-sm font-medium text-fg hover:underline">
                      {p.name}
                    </Link>
                    <span className="block text-xs text-muted">
                      {p.days} days from {p.startDate}
                      {p.continuedFromId ? " · created automatically" : ""}
                      {p.autoContinue ? ` · next ${p.days} days planned on ${createOn}` : ""}
                    </span>
                    {p.autoContinueNote && <span className="mt-1 block text-xs text-danger">{p.autoContinueNote}</span>}
                  </span>
                  {p.autoContinue && <Badge tone="primary">Continues</Badge>}
                  <AutoContinueSwitch planId={p.id} enabled={p.autoContinue} disabled={!ctx.can("content.create")} label={`Auto-continue ${p.name}`} />
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title="Recent automation activity" description="From the audit log." />
        <CardBody>
          {log.length === 0 ? (
            <p className="text-sm text-muted">No automation changes yet.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {log.map((l) => (
                <li key={l.id} className="flex flex-wrap justify-between gap-x-4 text-fg-2">
                  <span>
                    <span className="font-medium text-fg">{nameOf(l.actorUserId)}</span> · {AUTOMATION_AUDIT[l.action] ?? l.action}
                  </span>
                  <span className="text-xs text-muted">{formatInZone(l.createdAt, tz)}</span>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </>
  );
}
