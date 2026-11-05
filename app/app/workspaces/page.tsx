import Link from "next/link";
import { AlertTriangle, ArrowRight, CircleAlert, Info, Plus } from "lucide-react";
import { requireWorkspace } from "@/lib/workspace";
import { workspaceSummaries } from "@/lib/agency-data";
import { attentionItems, sortByAttention, type Attention, type WorkspaceSummary } from "@/lib/agency";
import { ROLE_LABELS, type Role } from "@/lib/permissions";
import { formatNumber, formatPercent, cn } from "@/lib/utils";
import { PageHeader, Stat } from "@/components/ui/misc";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { DemoBadge } from "@/components/domain";
import { OpenInWorkspace } from "./client";

export const metadata = { title: "All workspaces" };

const LEVEL = {
  danger: { icon: CircleAlert, cls: "text-danger" },
  warning: { icon: AlertTriangle, cls: "text-warning" },
  info: { icon: Info, cls: "text-muted" },
} as const;

function Change({ value, unit = "%" }: { value: number | null; unit?: string }) {
  if (value === null || !Number.isFinite(value)) return null;
  const v = unit === "%" ? Math.round(value) : Math.round(value * 10) / 10;
  if (v === 0) return <span className="text-xs text-muted">no change</span>;
  return (
    <span className={cn("text-xs tabular", v > 0 ? "text-success" : "text-danger")}>
      {v > 0 ? "↑" : "↓"} {Math.abs(v)}
      {unit === "%" ? "%" : " pts"}
    </span>
  );
}

function AttentionList({ s, activeId }: { s: WorkspaceSummary; activeId: string }) {
  const items = attentionItems(s);
  if (items.length === 0) return <span className="text-xs text-success">All good</span>;
  return (
    <ul className="space-y-1">
      {items.map((a: Attention) => {
        const L = LEVEL[a.level];
        return (
          <li key={a.text}>
            <OpenInWorkspace workspaceId={s.id} activeId={activeId} href={a.href} name={s.name} className={cn("text-left text-xs hover:underline", L.cls)}>
              <L.icon className="size-3.5 shrink-0" aria-hidden /> {a.text}
            </OpenInWorkspace>
          </li>
        );
      })}
    </ul>
  );
}

function planLabel(s: WorkspaceSummary) {
  if (s.status === "trialing") return `${s.planName} trial`;
  if (s.status === "none") return "No plan";
  return s.planName;
}

export default async function WorkspacesPage() {
  const ctx = await requireWorkspace();
  const summaries = sortByAttention(await workspaceSummaries(ctx.memberships));
  const withKpis = summaries.filter((s) => s.kpis);
  const totals = {
    reach: withKpis.reduce((n, s) => n + s.kpis!.reach, 0),
    posts: withKpis.reduce((n, s) => n + s.kpis!.posts, 0),
    approvals: summaries.reduce((n, s) => n + (s.awaitingApproval ?? 0), 0),
    attention: summaries.filter((s) => attentionItems(s).some((a) => a.level !== "info")).length,
  };
  const activeId = ctx.workspace.id;

  return (
    <>
      <PageHeader
        title="All workspaces"
        description="Every brand or client you work on, with the last 30 days and what needs attention. Click a workspace to switch to it."
        actions={
          <ButtonLink href="/onboarding?new=1" variant="secondary">
            <Plus /> New workspace
          </ButtonLink>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Workspaces" value={formatNumber(summaries.length)} />
        <Stat label="Need attention" value={formatNumber(totals.attention)} hint="Failures, approvals, billing or accounts" />
        <Stat label="Waiting for approval" value={formatNumber(totals.approvals)} />
        <Stat label="Reach, last 30 days" value={formatNumber(totals.reach, { compact: true })} hint={`${formatNumber(totals.posts)} posts across workspaces you can see analytics for`} />
      </div>

      <Card>
        <CardHeader title="Workspaces" description="Most urgent first. Numbers appear where your role in that workspace includes them." />
        <div className="hidden lg:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-y border-border bg-subtle/60 text-left text-xs font-medium text-muted">
                <th className="px-5 py-2.5 font-medium">Workspace</th>
                <th className="px-3 py-2.5 text-right font-medium">Reach (30d)</th>
                <th className="px-3 py-2.5 text-right font-medium">Engagement</th>
                <th className="px-3 py-2.5 text-right font-medium">Posts</th>
                <th className="px-3 py-2.5 text-right font-medium">Next 7 days</th>
                <th className="px-3 py-2.5 font-medium">Needs attention</th>
                <th className="px-5 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {summaries.map((s) => (
                <tr key={s.id} className={cn("align-top", s.id === activeId && "bg-primary-soft/30")}>
                  <td className="px-5 py-3">
                    <p className="flex flex-wrap items-center gap-1.5 font-medium text-fg">
                      {s.name} {s.id === activeId && <Badge tone="primary">Current</Badge>} {s.isDemo && <DemoBadge />}
                    </p>
                    <p className="mt-0.5 text-xs text-muted">
                      {ROLE_LABELS[s.role as Role]?.label ?? s.role} · {planLabel(s)} · {formatNumber(s.accounts)} account{s.accounts === 1 ? "" : "s"}
                    </p>
                  </td>
                  <td className="px-3 py-3 text-right">
                    {s.kpis ? (
                      <>
                        <p className="tabular text-fg">{formatNumber(s.kpis.reach)}</p>
                        <Change value={s.kpis.reachChange} />
                      </>
                    ) : (
                      <span className="text-faint">—</span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right">
                    {s.kpis?.engagementRate != null ? (
                      <>
                        <p className="tabular text-fg">{formatPercent(s.kpis.engagementRate)}</p>
                        <Change value={s.kpis.engagementRateChange} unit="pts" />
                      </>
                    ) : (
                      <span className="text-faint">—</span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right tabular">{s.kpis ? formatNumber(s.kpis.posts) : <span className="text-faint">—</span>}</td>
                  <td className="px-3 py-3 text-right tabular">{formatNumber(s.scheduledNext7Days)}</td>
                  <td className="px-3 py-3">
                    <AttentionList s={s} activeId={activeId} />
                  </td>
                  <td className="px-5 py-3 text-right">
                    <OpenInWorkspace workspaceId={s.id} activeId={activeId} href="/app" name={s.name} className="text-sm font-medium whitespace-nowrap text-primary hover:underline">
                      Open <ArrowRight className="size-3.5" />
                    </OpenInWorkspace>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Phones and tablets: one block per workspace. */}
        <ul className="divide-y divide-border border-t border-border lg:hidden">
          {summaries.map((s) => (
            <li key={s.id} className={cn("space-y-2.5 px-5 py-4", s.id === activeId && "bg-primary-soft/30")}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-1.5 font-medium text-fg">
                    {s.name} {s.id === activeId && <Badge tone="primary">Current</Badge>} {s.isDemo && <DemoBadge />}
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    {ROLE_LABELS[s.role as Role]?.label ?? s.role} · {planLabel(s)}
                  </p>
                </div>
                <OpenInWorkspace workspaceId={s.id} activeId={activeId} href="/app" name={s.name} className="shrink-0 text-sm font-medium text-primary">
                  Open <ArrowRight className="size-3.5" />
                </OpenInWorkspace>
              </div>
              <dl className="grid grid-cols-3 gap-2 rounded-lg bg-subtle/60 px-3 py-2 text-xs">
                <div>
                  <dt className="text-muted">Reach 30d</dt>
                  <dd className="font-semibold text-fg tabular">{s.kpis ? formatNumber(s.kpis.reach, { compact: true }) : "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted">Engagement</dt>
                  <dd className="font-semibold text-fg tabular">{s.kpis?.engagementRate != null ? formatPercent(s.kpis.engagementRate) : "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted">Next 7 days</dt>
                  <dd className="font-semibold text-fg tabular">{formatNumber(s.scheduledNext7Days)}</dd>
                </div>
              </dl>
              <AttentionList s={s} activeId={activeId} />
            </li>
          ))}
        </ul>
      </Card>

      {summaries.length === 1 && (
        <p className="mt-4 text-sm text-muted">
          Managing more than one brand or client? Give each its own workspace so content, analytics and team access stay separate.{" "}
          <Link href="/onboarding?new=1" className="font-medium text-primary hover:underline">
            Create a workspace
          </Link>
        </p>
      )}
    </>
  );
}
