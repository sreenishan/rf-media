import Link from "next/link";
import { ListChecks } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { parseJson } from "@/lib/json";
import { getEntitlements } from "@/lib/billing/entitlements";
import { relativeTime, cn } from "@/lib/utils";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { ConfidenceBadge, PriorityBadge, PlatformIcon } from "@/components/domain";
import { UpgradeCard } from "@/components/upgrade-card";
import { RecActions, RefreshPlan } from "./client";

export const metadata = { title: "Action plan" };

const TABS = [
  { key: "new", label: "New" },
  { key: "accepted", label: "In progress" },
  { key: "completed", label: "Done" },
  { key: "dismissed", label: "Dismissed" },
] as const;

const CATEGORY_POST: Record<string, { goal: string; format?: string }> = {
  format: { goal: "engagement" },
  pillar: { goal: "engagement" },
  timing: { goal: "engagement" },
  content: { goal: "awareness" },
  conversion: { goal: "leads" },
  consistency: { goal: "engagement" },
};

export default async function PlanPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await requireWorkspace("analytics.view");
  const sp = await searchParams;
  const status = TABS.some((t) => t.key === sp.status) ? sp.status! : "new";
  const ent = await getEntitlements(ctx.workspace.id);
  const [recs, counts, accounts] = await Promise.all([
    db.recommendation.findMany({ where: { workspaceId: ctx.workspace.id, status }, orderBy: { createdAt: "desc" } }),
    db.recommendation.groupBy({ by: ["status"], where: { workspaceId: ctx.workspace.id }, _count: true }),
    db.socialAccount.findMany({ where: { workspaceId: ctx.workspace.id }, select: { id: true, platform: true, displayName: true } }),
  ]);
  const order = { high: 0, medium: 1, low: 2 } as Record<string, number>;
  recs.sort((a, b) => (order[a.priority] ?? 1) - (order[b.priority] ?? 1));
  const count = (s: string) => counts.find((c) => c.status === s)?._count ?? 0;
  const canManage = ctx.can("insights.manage");
  const total = counts.reduce((s, c) => s + c._count, 0);
  const done = count("completed");

  return (
    <>
      <PageHeader
        title="Growth action plan"
        description="Specific, prioritised actions based on your audits and analytics. Each one shows the evidence behind it and the expected direction of impact — never a guarantee."
        actions={canManage && ent.has("action_plan") && <RefreshPlan />}
        eyebrow={total > 0 ? <Badge tone="success">{done} of {total} completed</Badge> : undefined}
      />
      {!ent.has("action_plan") && <UpgradeCard feature="action_plan" />}

      <div className="mb-5 flex gap-1 overflow-x-auto border-b border-border">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/app/plan?status=${t.key}`}
            className={cn("-mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap", status === t.key ? "border-primary text-fg" : "border-transparent text-muted hover:text-fg")}
          >
            {t.label}
            <span className="rounded-full bg-subtle px-1.5 text-xs tabular text-muted">{count(t.key)}</span>
          </Link>
        ))}
      </div>

      {recs.length === 0 ? (
        <Card>
          <EmptyState
            icon={ListChecks}
            title={status === "new" ? "No new recommendations" : `Nothing ${TABS.find((t) => t.key === status)!.label.toLowerCase()}`}
            description={status === "new" ? "Run an audit to generate recommendations from your latest data. We avoid generic advice — if the data doesn't support an action, we won't suggest it." : undefined}
            action={status === "new" && <ButtonLink href="/app/audit" variant="secondary">Go to audit</ButtonLink>}
          />
        </Card>
      ) : (
        <ul className="space-y-4">
          {recs.map((r) => {
            const evidence = parseJson<string[]>(r.evidenceJson, []);
            const account = accounts.find((a) => a.id === r.socialAccountId);
            const post = CATEGORY_POST[r.category];
            const studioHref = `/app/studio?${new URLSearchParams({ topic: `${r.title}: ${r.nextStep}`.slice(0, 400), goal: post?.goal ?? "engagement", ...(account && { account: account.id }) })}`;
            return (
              <Card key={r.id} className="p-5">
                <div className="flex flex-col gap-4 lg:flex-row">
                  <div className="min-w-0 flex-1">
                    <div className="mb-2 flex flex-wrap items-center gap-1.5">
                      <PriorityBadge level={r.priority} />
                      <Badge>{r.effort} effort</Badge>
                      <ConfidenceBadge level={r.confidence} />
                      {account && (
                        <span className="ml-1 flex items-center gap-1.5 text-xs text-muted">
                          <PlatformIcon platform={account.platform} size="sm" /> {account.displayName}
                        </span>
                      )}
                    </div>
                    <h3 className="text-[15px] font-semibold">{r.title}</h3>
                    <div className="mt-3 grid gap-4 md:grid-cols-2">
                      <div>
                        <p className="mb-1 text-xs font-medium text-muted">Evidence</p>
                        <ul className="space-y-1 text-[13px] text-fg-2">
                          {evidence.map((e) => (
                            <li key={e} className="flex gap-2">
                              <span className="mt-2 size-1 shrink-0 rounded-full bg-faint" />
                              {e}
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <p className="mb-1 text-xs font-medium text-muted">Suggested next step</p>
                        <p className="text-[13px] text-fg-2">{r.nextStep || r.description}</p>
                        <p className="mt-2 text-xs text-muted">Expected direction: {r.expectedImpact}</p>
                      </div>
                    </div>
                    <p className="mt-3 text-[11px] text-faint">
                      From {r.source === "audit" ? "account audit" : r.source} · {relativeTime(r.createdAt)}
                    </p>
                  </div>
                  {canManage && <RecActions id={r.id} status={r.status} studioHref={ctx.can("content.create") ? studioHref : null} />}
                </div>
              </Card>
            );
          })}
        </ul>
      )}
    </>
  );
}
