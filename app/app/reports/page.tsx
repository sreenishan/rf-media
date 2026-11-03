import Link from "next/link";
import { FileText } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { parseJson } from "@/lib/json";
import { formatDate, relativeTime } from "@/lib/utils";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { DemoBadge } from "@/components/domain";
import { NewReport, ReportRowActions } from "./client";

export const metadata = { title: "Reports" };

export default async function ReportsPage() {
  const ctx = await requireWorkspace("analytics.view");
  const reports = await db.report.findMany({ where: { workspaceId: ctx.workspace.id }, orderBy: { createdAt: "desc" }, take: 50 });
  const users = await db.user.findMany({ where: { id: { in: [...new Set(reports.map((r) => r.createdById))] } }, select: { id: true, name: true } });
  const canCreate = ctx.can("reports.create");
  return (
    <>
      <PageHeader
        title="Reports"
        description="Snapshot your results for a period to share with your team or clients. Reports keep the numbers as they were when created."
        actions={canCreate && <NewReport timeZone={ctx.workspace.timezone} />}
      />
      {reports.length === 0 ? (
        <Card>
          <EmptyState icon={FileText} title="No reports yet" description="Create a report to get a clean, printable summary of performance, top posts and progress on your action plan." action={canCreate && <NewReport timeZone={ctx.workspace.timezone} />} />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-border">
            {reports.map((r) => {
              const hasDemo = parseJson<{ hasDemo?: boolean }>(r.dataJson, {}).hasDemo === true;
              return (
                <li key={r.id} className="flex items-center gap-4 px-5 py-4 transition-colors hover:bg-subtle/60">
                  {/* The whole row (icon and text) is the link; delete stays a separate sibling control. */}
                  <Link href={`/app/reports/${r.id}`} className="group flex min-w-0 flex-1 items-center gap-4 rounded-md">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
                      <FileText className="size-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="line-clamp-2 text-sm font-medium text-fg group-hover:text-primary">{r.title}</p>
                      <p className="mt-0.5 flex flex-wrap gap-x-1.5 text-xs text-muted">
                        <span className="whitespace-nowrap">
                          {formatDate(r.periodStart, ctx.workspace.timezone)} – {formatDate(r.periodEnd, ctx.workspace.timezone)}
                        </span>
                        <span aria-hidden>·</span>
                        <span className="whitespace-nowrap">by {users.find((u) => u.id === r.createdById)?.name ?? "—"}</span>
                        <span aria-hidden>·</span>
                        <span className="whitespace-nowrap">{relativeTime(r.createdAt)}</span>
                      </p>
                      {(hasDemo || r.type === "advanced") && (
                        <span className="mt-1.5 flex flex-wrap gap-1.5">
                          {r.type === "advanced" && <Badge tone="primary">Advanced</Badge>}
                          {hasDemo && <DemoBadge />}
                        </span>
                      )}
                    </div>
                  </Link>
                  {canCreate && <ReportRowActions id={r.id} />}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </>
  );
}
