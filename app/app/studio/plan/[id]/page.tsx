import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowLeft, Loader2, RefreshCw, ShieldAlert } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { stringList } from "@/lib/json";
import { parsePlanSettings } from "@/lib/content-plan";
import { formatInZone, dayKey, timeZoneLabel } from "@/lib/time";
import { FORMAT_LABELS, getPlatform, type Format } from "@/lib/platforms";
import { GOALS } from "@/lib/content";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PageHeader, Progress } from "@/components/ui/misc";
import { PlatformIcon, StatusBadge } from "@/components/domain";
import { PlanActions, PlanProgressPoller } from "./plan-actions";
import { AutoContinueSwitch } from "@/app/app/automation/client";
import { CONTINUE_DAYS_BEFORE_END } from "@/lib/automation";
import { addDays, PLAN_BATCH_LEAD_DAYS } from "@/lib/content-plan";
import { isVideoFormat } from "@/lib/platforms";
import { needsPlanVideo } from "@/lib/plan-video";
import { brandMarkFrom } from "@/lib/design/slides";
import { uploadsEnabled } from "@/lib/media";
import { PlanVideos } from "./plan-videos";

export const metadata = { title: "Content plan" };
export const maxDuration = 60;

const RETRYING = "Retrying automatically.";

export default async function ContentPlanPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireWorkspace("content.create");
  const { id } = await params;
  const plan = await db.contentPlan.findFirst({ where: { id, workspaceId: ctx.workspace.id } });
  if (!plan) notFound();
  const tz = ctx.workspace.timezone;
  const settings = parsePlanSettings(plan.settings);
  const items = await db.contentItem.findMany({
    where: { contentPlanId: plan.id, workspaceId: ctx.workspace.id },
    include: { socialAccount: { select: { platform: true, displayName: true } } },
    orderBy: [{ scheduledAt: "asc" }, { createdAt: "asc" }],
  });
  const outline = new Map(settings.outline.map((o) => [o.id, o]));

  // A placeholder ("idea") is still being written unless its last attempt failed for good.
  const isWriting = (i: (typeof items)[number]) => i.status === "idea" && (!i.lastError || i.lastError.endsWith(RETRYING));
  const isFailed = (i: (typeof items)[number]) => i.status === "idea" && !!i.lastError && !i.lastError.endsWith(RETRYING);
  const writing = items.filter(isWriting).length;
  const failed = items.filter(isFailed).length;
  const drafted = items.length - writing - failed;
  const count = (s: string) => items.filter((i) => i.status === s).length;
  const fromTemplate = settings.outline.filter((o) => o.source === "template").length;

  const days = new Map<string, typeof items>();
  for (const item of items) {
    const key = item.scheduledAt ? dayKey(item.scheduledAt, tz) : "unscheduled";
    days.set(key, [...(days.get(key) ?? []), item]);
  }
  // Reel and video posts: which still need their video (made on this page, in the browser).
  const videoItems = items.filter((i) => isVideoFormat(i.format));
  const needVideo = videoItems.filter((i) => needsPlanVideo({ format: i.format, status: i.status, mediaAssetIds: stringList(i.mediaAssetIds) }));
  const videoWaiting = videoItems.filter((i) => i.status === "idea").length;
  const videoMade = videoItems.filter((i) => stringList(i.mediaAssetIds).length > 0).length;
  const brandMark = videoItems.length ? await planBrandMark(ctx.workspace.id, ctx.workspace.name) : null;

  const goal = GOALS.find((g) => g.value === settings.goal)?.label ?? settings.goal;
  const start = formatInZone(new Date(`${plan.startDate}T12:00:00Z`), "UTC", { dateStyle: "medium" });
  // The list below is on the workspace's clock (an account with its own zone posts at its own local time).
  const timesIn = timeZoneLabel(tz, items.find((i) => i.scheduledAt)?.scheduledAt ?? new Date(`${plan.startDate}T12:00:00Z`));

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href="/app/studio/plan" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-fg">
            <ArrowLeft className="size-3.5" /> Plan many posts
          </Link>
        }
        title={plan.name}
        description={`${plan.days} days from ${start} · Goal: ${goal} · ${settings.tone} tone · ${settings.language} · Times in ${timesIn}`}
        actions={
          <PlanActions
            id={plan.id}
            name={plan.name}
            requireApproval={ctx.workspace.requireApproval}
            counts={{ draft: count("draft"), approved: count("approved"), failed }}
            can={{ create: ctx.can("content.create"), publish: ctx.can("content.publish") }}
          />
        }
      />
      <PlanProgressPoller id={plan.id} active={writing > 0} />

      <Card className="mb-6 p-5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="font-medium text-fg">
            {drafted} of {items.length} drafts written
          </span>
          <span className="flex items-center gap-1.5 text-xs text-muted" role="status">
            {writing > 0 ? (
              <>
                <Loader2 className="size-3.5 animate-spin" /> Writing {writing} more in the background. You can leave this page.
              </>
            ) : failed > 0 ? (
              <>
                <AlertTriangle className="size-3.5 text-warning" /> {failed} could not be written. Retry them, or open one and write it yourself.
              </>
            ) : (
              "All drafts written. Review them, then send for approval or schedule."
            )}
          </span>
        </div>
        <Progress value={items.length ? (drafted / items.length) * 100 : 0} tone={failed ? "warning" : "primary"} label="Drafts written" valueText={`${drafted} of ${items.length}`} />
        <p className="mt-3 text-xs text-muted">
          {count("review")} in review · {count("approved")} approved · {count("scheduled")} scheduled · {count("published")} published
          {fromTemplate > 0 && ` · ${fromTemplate} topic${fromTemplate === 1 ? "" : "s"} from templates (the AI outline was unavailable or repeated itself)`}
        </p>
        {settings.batchEnd && (
          <p className="mt-1 text-xs text-muted">
            Posts from {formatInZone(new Date(`${settings.batchEnd}T12:00:00Z`), "UTC", { dateStyle: "medium" })} on are added {PLAN_BATCH_LEAD_DAYS} days before they&apos;re due, so every day of the plan gets its posts.
          </p>
        )}
        {settings.batchNote && <p className="mt-1 text-xs text-danger">{settings.batchNote}</p>}
      </Card>

      {brandMark && (
        <PlanVideos
          planId={plan.id}
          posts={needVideo.map((i) => ({ id: i.id, title: i.title }))}
          made={videoMade}
          waiting={videoWaiting}
          brand={brandMark}
          canMake={uploadsEnabled && ctx.can("media.manage")}
        />
      )}

      <Card className="mb-6 flex flex-wrap items-center gap-4 p-5">
        <div className="min-w-0 flex-1 basis-72">
          <p className="text-sm font-medium text-fg">Continue automatically</p>
          <p className="mt-0.5 text-[13px] text-muted">
            {plan.nextPlanId ? (
              <>
                The next period was already planned:{" "}
                <Link href={`/app/studio/plan/${plan.nextPlanId}`} className="text-primary hover:underline">
                  open the next plan
                </Link>
                .
              </>
            ) : (
              `Plan the next ${plan.days} days with the same settings on ${addDays(addDays(plan.startDate, plan.days), -CONTINUE_DAYS_BEFORE_END)}. ${ctx.workspace.automationMode === "automatic" ? "Fully automatic mode is on: drafts that pass every check are scheduled." : "Approval mode: drafts go to Approvals."}`
            )}
          </p>
          {plan.continuedFromId && <p className="mt-1 text-xs text-muted">This plan was created automatically.</p>}
          {plan.autoContinueNote && <p className="mt-1 text-xs text-danger">{plan.autoContinueNote}</p>}
        </div>
        <Link href="/app/automation" className="text-xs text-muted hover:text-fg">
          Automation settings
        </Link>
        <AutoContinueSwitch planId={plan.id} enabled={plan.autoContinue} disabled={!!plan.nextPlanId || !ctx.can("content.create")} label="Continue this plan automatically" />
      </Card>

      <div className="space-y-6">
        {[...days.entries()].map(([day, list]) => (
          <Card key={day}>
            <CardHeader title={day === "unscheduled" ? "No date" : formatInZone(list[0]!.scheduledAt!, tz, { weekday: "long", day: "numeric", month: "long" })} />
            <ul className="divide-y divide-border border-t border-border">
              {list.map((item) => {
                const o = outline.get(item.id);
                const flags = stringList(item.reviewFlags).length;
                const writingNow = isWriting(item);
                const failedNow = isFailed(item);
                return (
                  <li key={item.id}>
                    <Link href={`/app/studio/${item.id}`} className="flex flex-wrap items-start gap-3 px-5 py-3.5 hover:bg-subtle">
                      <span className="w-12 shrink-0 pt-0.5 text-sm text-muted tabular-nums">
                        {item.scheduledAt ? formatInZone(item.scheduledAt, tz, { hour: "2-digit", minute: "2-digit", hour12: false }) : "—"}
                      </span>
                      {item.socialAccount && <PlatformIcon platform={item.socialAccount.platform} size="sm" />}
                      <span className="min-w-0 flex-1 basis-64 space-y-1">
                        <span className="block font-medium text-fg">{item.title || "Untitled"}</span>
                        <span className="block text-xs text-muted">
                          {item.socialAccount ? `${getPlatform(item.socialAccount.platform).name} · ${item.socialAccount.displayName} · ` : ""}
                          {FORMAT_LABELS[item.format as Format] ?? item.format}
                          {isVideoFormat(item.format) && item.status !== "idea" ? (stringList(item.mediaAssetIds).length ? " · video added" : " · needs a video") : ""}
                          {o ? ` · ${o.category}` : ""}
                        </span>
                        {item.hook && !writingNow && <span className="block truncate text-[13px] text-fg-2">{item.hook}</span>}
                        {o?.why && <span className="block text-xs text-muted">Why: {o.why}</span>}
                        {failedNow && (
                          <span className="flex items-start gap-1.5 text-xs text-danger">
                            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {item.lastError}
                          </span>
                        )}
                        {writingNow && item.lastError && (
                          <span className="flex items-start gap-1.5 text-xs text-warning">
                            <RefreshCw className="mt-0.5 size-3.5 shrink-0" /> {item.lastError}
                          </span>
                        )}
                        {flags > 0 && !writingNow && (
                          <span className="flex items-start gap-1.5 text-xs text-fg-2">
                            <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-warning" /> {flags} item{flags === 1 ? "" : "s"} to check before publishing
                          </span>
                        )}
                      </span>
                      <span className="shrink-0">
                        {writingNow ? (
                          <Badge tone="neutral">
                            <Loader2 className="size-3 animate-spin" /> Writing
                          </Badge>
                        ) : failedNow ? (
                          <Badge tone="danger">Not written</Badge>
                        ) : (
                          <StatusBadge status={item.status} />
                        )}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Card>
        ))}
      </div>
    </>
  );
}

/** The badge, name, handle and website shown on the videos, as in the Video maker. */
async function planBrandMark(workspaceId: string, workspaceName: string) {
  const [brand, accounts] = await Promise.all([
    db.brandProfile.findUnique({ where: { workspaceId } }),
    db.socialAccount.findMany({ where: { workspaceId, connectionStatus: "connected", isDemo: false }, orderBy: { createdAt: "asc" } }),
  ]);
  const handle = (accounts.find((a) => a.platform === "instagram") ?? accounts[0])?.username ?? "";
  return brandMarkFrom({ businessName: brand?.businessName ?? "", workspaceName, website: brand?.website ?? "", colors: stringList(brand?.brandColors), handle });
}
