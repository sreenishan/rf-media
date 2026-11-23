import Link from "next/link";
import { ShieldCheck, Search } from "lucide-react";
import { requireSuperAdmin } from "@/lib/admin-guard";
import { isSuperAdmin, parseAdminEmails, SCHEDULER_GRACE_MINUTES, SCHEDULER_INTERVAL_MINUTES, schedulerHealth } from "@/lib/admin";
import { getCurrentUser } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { adminOverview } from "@/lib/admin-data";
import { formatDate, formatDateTime, formatNumber, cn } from "@/lib/utils";
import { Stat } from "@/components/ui/misc";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Logo } from "@/components/logo";

/**
 * The title is only set for admins: static metadata is sent even with a 404, which would reveal that
 * this page exists to anyone who requests it.
 */
export async function generateMetadata() {
  const admin = isSuperAdmin(await getCurrentUser(), parseAdminEmails(env.SUPERADMIN_EMAILS));
  return { title: admin ? "Internal admin" : "Page not found", robots: { index: false, follow: false } };
}
export const dynamic = "force-dynamic";

const STATUS_TONE = { trialing: "info", active: "success", past_due: "warning", canceled: "neutral", none: "neutral" } as const;
const TZ = "Asia/Kolkata";

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const admin = await requireSuperAdmin(q ? `/admin?q=${q}` : "/admin");
  const data = await adminOverview({ q: q?.trim() || undefined });
  const t = data.totals;
  const j = data.jobs;
  const mins = (d: Date | null) => (d ? Math.round((Date.now() - d.getTime()) / 60_000) : null);
  const schedulerMins = mins(j.schedulerCalledAt);
  const lastJobMins = mins(j.lastSucceededAt);
  const ago = (m: number | null) => (m === null ? "never" : m < 1 ? "just now" : `${formatNumber(m)} min ago`);

  return (
    <div className="min-h-dvh bg-bg">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Logo />
            <Badge tone="warning">
              <ShieldCheck className="size-3" /> Internal admin
            </Badge>
          </div>
          <p className="text-xs text-muted">
            Signed in as {admin.email} · read-only · every visit is logged ·{" "}
            <Link href="/app" className="text-primary hover:underline">
              Back to app
            </Link>
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Stat label="Users" value={formatNumber(t.users)} hint={`${formatNumber(t.newUsers)} new this week · ${formatNumber(t.verifiedUsers)} verified`} />
          <Stat label="Workspaces" value={formatNumber(t.workspaces)} />
          <Stat label="On trial" value={formatNumber(t.trialing)} />
          <Stat label="Paying" value={formatNumber(t.paying)} />
          <Stat label="Payment overdue" value={formatNumber(t.pastDue)} />
          <Stat
            label="Scheduler"
            value={{ never: "Never called", healthy: "Healthy", silent: `Silent ${formatNumber(schedulerMins ?? 0)} min` }[schedulerHealth(schedulerMins)]}
            hint={`Last call ${ago(schedulerMins)} · last job run ${ago(lastJobMins)} · ${formatNumber(j.due)} due · ${formatNumber(j.overdue)} overdue · ${formatNumber(j.stuck)} stuck`}
          />
        </div>

        {(j.overdue > 0 || j.stuck > 0) && (
          <div className="rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning">
            {j.overdue > 0 && (
              <p>
                {formatNumber(j.overdue)} job{j.overdue === 1 ? " has" : "s have"} waited over {SCHEDULER_GRACE_MINUTES} minutes. Check that the external scheduler (cron-job.org) is calling /api/jobs/run every {SCHEDULER_INTERVAL_MINUTES} minutes.
              </p>
            )}
            {j.stuck > 0 && <p>{formatNumber(j.stuck)} job{j.stuck === 1 ? " is" : "s are"} stuck running; they're released automatically on the next run.</p>}
          </div>
        )}

        <Card>
          <CardHeader
            title="Workspaces"
            description={`${q ? `Matching “${q}” · ` : ""}newest first, up to 200. Usage is this calendar month; posts are the last 30 days.`}
            action={
              <form className="relative" role="search">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-faint" />
                <input name="q" defaultValue={q ?? ""} placeholder="Search workspaces" aria-label="Search workspaces" className="h-9 w-56 rounded-lg border border-border bg-surface pr-3 pl-8 text-sm" />
              </form>
            }
          />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead>
                <tr className="border-y border-border bg-subtle/60 text-left text-xs text-muted">
                  <th className="px-5 py-2.5 font-medium">Workspace</th>
                  <th className="px-3 py-2.5 font-medium">Owner</th>
                  <th className="px-3 py-2.5 font-medium">Plan</th>
                  <th className="px-3 py-2.5 text-right font-medium">Members</th>
                  <th className="px-3 py-2.5 text-right font-medium">Accounts</th>
                  <th className="px-3 py-2.5 text-right font-medium">Published 30d</th>
                  <th className="px-3 py-2.5 text-right font-medium">AI this month</th>
                  <th className="px-3 py-2.5 text-right font-medium">Failed posts</th>
                  <th className="px-5 py-2.5 font-medium">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.workspaces.map((w) => (
                  <tr key={w.id}>
                    <td className="px-5 py-2.5">
                      <p className="font-medium text-fg">{w.name}</p>
                      {!w.onboarded && <p className="text-xs text-muted">Setup not finished</p>}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-fg-2">{w.ownerEmail}</td>
                    <td className="px-3 py-2.5">
                      <Badge tone={STATUS_TONE[w.status as keyof typeof STATUS_TONE] ?? "neutral"}>
                        {w.plan} · {w.status.replace("_", " ")}
                      </Badge>
                      {w.periodEnd && <p className="mt-0.5 text-xs text-muted">{w.status === "trialing" ? "Trial ends" : "Period ends"} {formatDate(w.periodEnd, TZ)}</p>}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular">{w.members}</td>
                    <td className="px-3 py-2.5 text-right tabular">{w.accounts}</td>
                    <td className="px-3 py-2.5 text-right tabular">{w.postsPublished30d}</td>
                    <td className="px-3 py-2.5 text-right tabular">{formatNumber(w.aiThisMonth)}</td>
                    <td className={cn("px-3 py-2.5 text-right tabular", w.failedPosts > 0 && "font-medium text-danger")}>{w.failedPosts}</td>
                    <td className="px-5 py-2.5 text-xs whitespace-nowrap text-muted">{formatDate(w.createdAt, TZ)}</td>
                  </tr>
                ))}
                {data.workspaces.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-5 py-8 text-center text-sm text-muted">
                      No workspaces match.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title="Failed jobs (last 7 days)" description="Jobs that ran out of retries. Publishing failures also show to the workspace on its Publishing page." />
            {j.dead.length === 0 ? (
              <p className="px-5 pb-5 text-sm text-success">None.</p>
            ) : (
              <ul className="divide-y divide-border border-t border-border text-sm">
                {j.dead.map((job) => (
                  <li key={job.id} className="px-5 py-2.5">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-fg">{job.type}</span>
                      <span className="text-xs text-muted">
                        {job.attempts}/{job.maxAttempts} attempts · {formatDateTime(job.updatedAt, TZ)}
                      </span>
                    </p>
                    {job.lastError && <p className="mt-0.5 line-clamp-2 text-xs text-danger">{job.lastError}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Admin access log" description="The last 20 visits to this page, including this one." />
            <ul className="divide-y divide-border border-t border-border text-sm">
              {data.recentAccess.map((a) => (
                <li key={a.id} className="flex flex-wrap justify-between gap-2 px-5 py-2">
                  <span className="text-fg-2">{a.email}</span>
                  <span className="text-xs text-muted">
                    {a.path} · {formatDateTime(a.createdAt, TZ)}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </main>
    </div>
  );
}
