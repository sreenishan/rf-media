import { Clock, Lightbulb, PenLine } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { bestTimeFor } from "@/lib/analytics/queries";
import { MIN_TOTAL_POSTS, WEEKDAYS, WINDOWS, type Metric } from "@/lib/analytics/best-time";
import { getEntitlements } from "@/lib/billing/entitlements";
import { FORMAT_LABELS, getPlatform, type Format } from "@/lib/platforms";
import { postZone, timeZoneLabel } from "@/lib/time";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ButtonLink } from "@/components/ui/button";
import { ConfidenceBadge, DataSource} from "@/components/domain";
import { Heatmap, CompareBars } from "@/components/charts";
import { UpgradeCard } from "@/components/upgrade-card";
import { ParamSelect } from "@/components/param-select";
import { NavLink } from "@/components/nav-progress";
import { cn } from "@/lib/utils";

export const metadata = { title: "Best time to post" };

const FULL_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const METRICS = [
  ["engagementRate", "Engagement rate"],
  ["reach", "Reach"],
] as const;

export default async function BestTimePage({ searchParams }: { searchParams: Promise<{ account?: string; metric?: string; format?: string }> }) {
  const ctx = await requireWorkspace("analytics.view");
  const sp = await searchParams;
  const ent = await getEntitlements(ctx.workspace.id);
  const accounts = await db.socialAccount.findMany({ where: { workspaceId: ctx.workspace.id, connectionStatus: { not: "disconnected" } } });
  const account = accounts.find((a) => a.id === sp.account);
  const tz = postZone(account, ctx.workspace.timezone);
  const metric: Metric = sp.metric === "reach" ? "reach" : "engagementRate";
  const formats = [...new Set(accounts.flatMap((a) => getPlatform(a.platform).formats))];

  if (!ent.has("best_time")) {
    return (
      <>
        <PageHeader title="Best time to post" description="Find the weekday and time windows when your audience responds most." />
        <UpgradeCard feature="best_time" />
      </>
    );
  }

  // Each post is read in its own account's zone; the workspace's is for accounts that follow it.
  const result = accounts.length ? await bestTimeFor(ctx.workspace.id, { accountIds: account ? [account.id] : undefined, metric, format: sp.format, timeZone: ctx.workspace.timezone }) : null;
  const metricLabel = metric === "reach" ? "reach" : "engagement rate";
  const lastSync = accounts.reduce<Date | null>((m, a) => (a.lastSyncAt && (!m || a.lastSyncAt > m) ? a.lastSyncAt : m), null);
  // Links that keep the current account/format filters (empty values left out).
  const filterParams = { ...(sp.account && { account: sp.account }), ...(sp.format && { format: sp.format }) };
  const hrefWith = (extra: Record<string, string>, path = "/app/best-time") => {
    const q = new URLSearchParams({ ...filterParams, ...extra }).toString();
    return q ? `${path}?${q}` : path;
  };
  const recs = result?.recommendations ?? [];

  return (
    <>
      <PageHeader
        title="Best time to post"
        description={`Estimated from your own posts — when they performed best relative to your typical ${metricLabel}. Times in ${timeZoneLabel(tz)}.`}
        actions={
          <>
            <ParamSelect name="account" value={sp.account ?? ""} label="All accounts" ariaLabel="Account" options={accounts.map((a) => ({ value: a.id, label: `${getPlatform(a.platform).name} · ${a.displayName}` }))} />
            <ParamSelect name="format" value={sp.format ?? ""} label="All formats" ariaLabel="Format" options={formats.map((f) => ({ value: f, label: FORMAT_LABELS[f as Format] }))} />
            {/* Not a filter: decides what "best" means, so both options stay visible. */}
            <div role="group" aria-label="Rank windows by" className="inline-flex items-center gap-0.5 rounded-2xl border border-border bg-subtle p-0.5">
              {METRICS.map(([m, l]) => (
                <NavLink
                  key={m}
                  href={hrefWith(m === "reach" ? { metric: "reach" } : {})}
                  scroll={false}
                  aria-current={metric === m ? "true" : undefined}
                  className={cn(
                    "inline-flex h-[30px] items-center rounded-md px-3 text-[13px] font-medium whitespace-nowrap transition-colors",
                    metric === m ? "bg-surface text-fg shadow-[var(--shadow-card)]" : "text-muted hover:text-fg",
                  )}
                >
                  {l}
                </NavLink>
              ))}
            </div>
          </>
        }
      />

      {!result ? (
        <Card>
          <EmptyState icon={Clock} title="Connect an account first" description="We estimate posting windows from your own published posts." action={<ButtonLink href="/app/accounts">Connect an account</ButtonLink>} />
        </Card>
      ) : result.status === "insufficient" && result.cells.length === 0 ? (
        <Card>
          <EmptyState
            icon={Clock}
            title="Not enough data yet"
            description={`${result.explanation} Keep publishing — this page updates automatically as new posts are synced.`}
          />
          <p className="border-t border-border px-5 py-3 text-center text-xs text-muted">We need at least {MIN_TOTAL_POSTS} posts with performance data. We won't guess.</p>
        </Card>
      ) : (
        <>
          {/* Columns follow the number of recommendations so one or two never leave empty slots. */}
          <div className={cn("mb-6 grid gap-4", recs.length >= 3 ? "lg:grid-cols-3" : recs.length === 2 && "lg:grid-cols-2")}>
            {recs.length === 0 ? (
              <Card>
                <EmptyState icon={Lightbulb} title="No clear winner yet" description={result.explanation} className="py-8" />
              </Card>
            ) : (
              recs.map((r, i) => (
                <Card key={r.label} className={cn("p-5", i === 0 && "border-primary/30 ring-1 ring-primary/10")}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-xs font-medium text-muted">
                      <span aria-hidden className="flex size-6 items-center justify-center rounded-md bg-primary-soft text-xs font-semibold text-primary">
                        {i + 1}
                      </span>
                      {i === 0 ? "Best window" : `Alternative ${i}`}
                    </span>
                    <ConfidenceBadge level={r.confidence} />
                  </div>
                  <p className={cn("mt-2 font-semibold tracking-tight", i === 0 ? "text-xl" : "text-lg")}>
                    {FULL_DAYS[r.day]}, {WINDOWS[r.window]!.label}
                  </p>
                  <p className="mt-1 text-sm text-fg-2">
                    Posts here reached <span className="font-medium text-fg">{r.index.toFixed(2)}×</span> your typical {metricLabel}
                    {r.liftPercent > 0 && <> (+{r.liftPercent.toFixed(0)}%)</>}.
                  </p>
                  <p className="mt-3 border-t border-border pt-3 text-xs text-muted">
                    Why: median of {r.samples} posts in this window, compared with the median across all {result.totalPosts} posts. {r.confidence === "low" ? "Small sample — treat as a test." : ""}
                  </p>
                  {i === 0 && ctx.can("content.create") && (
                    <div className="mt-4">
                      <ButtonLink size="sm" href={hrefWith({}, "/app/studio")}>
                        <PenLine /> Create a post
                      </ButtonLink>
                    </div>
                  )}
                </Card>
              ))
            )}
          </div>

          <Card className="mb-6">
            <CardHeader title="Weekly pattern" description={`Each cell: median ${metricLabel} of posts in that window ÷ your overall median. Tap, hover or focus a cell to see how many posts it's based on.`} />
            <CardBody>
              <Heatmap
                cells={result.cells}
                days={WEEKDAYS}
                windows={WINDOWS}
                minSamples={result.minSamples}
                highlight={result.recommendations.map((r) => ({ day: r.day, window: r.window }))}
                metricLabel={metricLabel}
              />
              <DataSource className="mt-4" source="Platform-reported post metrics" syncedAt={lastSync} sample={`${result.totalPosts} posts, last 180 days`} />
            </CardBody>
          </Card>

          <div className="mb-6 grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="By weekday" description="Useful when individual windows have few posts." />
              <CardBody>
                <CompareBars
                  valueLabel="Index"
                  unit="index"
                  rows={[1, 2, 3, 4, 5, 6, 0].map((d) => {
                    const x = result.byDay.find((b) => b.day === d)!;
                    return { label: FULL_DAYS[d]!, value: x.index, meta: `${x.samples} posts` };
                  })}
                  baseline={{ value: 1, label: "1.0× = your typical performance" }}
                />
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="By time of day" description="All days combined, per time window." />
              <CardBody>
                <CompareBars
                  valueLabel="Index"
                  unit="index"
                  rows={result.byWindow.map((w) => ({ label: WINDOWS[w.window]!.label, value: w.index, meta: `${w.samples} posts` }))}
                  baseline={{ value: 1, label: "1.0× = your typical performance" }}
                />
              </CardBody>
            </Card>
          </div>

          <Card>
            <CardHeader title="How this is calculated" />
            <CardBody className="space-y-2 text-sm text-fg-2">
              <ol className="list-decimal space-y-1.5 pl-5">
                <li>Every post's publish time is converted to the account's timezone ({tz.replace(/_/g, " ")}).</li>
                <li>Posts are grouped by weekday and 3-hour window (overnight, 12–6 am, is one 6-hour window).</li>
                <li>Each post's {metricLabel} is divided by your overall median, so windows are compared to your own normal — not to other accounts.</li>
                <li>Posts from the last 30 days count double, so the estimate follows recent changes.</li>
                <li>A window needs at least {result.minSamples} posts before we recommend it. Confidence reflects sample size and how much it stands out.</li>
              </ol>
              <p className="text-xs text-muted">This is an estimate from past results, not a guarantee. Platform algorithms, content and audience change — test recommended windows and compare.</p>
            </CardBody>
          </Card>
        </>
      )}
    </>
  );
}
