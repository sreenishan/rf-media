"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CalendarCheck, RefreshCw, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { useAction } from "@/components/use-action";
import { continuePlanDrafts, deletePlan, retryPlanDrafts, schedulePlan, submitPlanForReview } from "../actions";

/** While drafts are being written, refreshes the page and keeps the background drafting moving. */
export function PlanProgressPoller({ id, active }: { id: string; active: boolean }) {
  const router = useRouter();
  React.useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      void continuePlanDrafts({ id }).finally(() => router.refresh());
    }, 6000);
    return () => clearInterval(timer);
  }, [active, id, router]);
  return null;
}

export function PlanActions({
  id,
  name,
  requireApproval,
  counts,
  can,
}: {
  id: string;
  name: string;
  requireApproval: boolean;
  counts: { draft: number; approved: number; failed: number };
  can: { create: boolean; publish: boolean };
}) {
  const router = useRouter();
  const refresh = { onSuccess: () => router.refresh() };
  const retry = useAction(retryPlanDrafts, refresh);
  const submit = useAction(submitPlanForReview, refresh);
  const schedule = useAction(schedulePlan, refresh);
  const remove = useAction(deletePlan, { onSuccess: () => router.push("/app/studio/plan") });
  const schedulable = requireApproval ? counts.approved : counts.draft + counts.approved;

  return (
    <>
      {can.create && counts.failed > 0 && (
        <Button variant="secondary" loading={retry.pending} onClick={() => retry.run({ id })}>
          <RefreshCw /> Retry {counts.failed}
        </Button>
      )}
      {can.create && counts.draft > 0 && (
        <Button variant={requireApproval ? "primary" : "secondary"} loading={submit.pending} onClick={() => submit.run({ id })}>
          <Send /> Send {counts.draft} for approval
        </Button>
      )}
      {can.publish && schedulable > 0 && (
        <ConfirmDialog
          destructive={false}
          title={`Schedule ${schedulable} post${schedulable === 1 ? "" : "s"}?`}
          description={
            requireApproval
              ? "Approved posts in this plan will publish at their planned times. Posts that fail a check (for example a missing image) stay as they are."
              : "Drafts and approved posts in this plan will publish at their planned times without further review. Posts that fail a check (for example a missing image) stay as they are."
          }
          confirmLabel="Schedule"
          onConfirm={() => schedule.run({ id })}
          trigger={
            <Button variant={requireApproval ? "secondary" : "primary"} loading={schedule.pending}>
              <CalendarCheck /> Schedule {schedulable}
            </Button>
          }
        />
      )}
      {can.create && (
        <ConfirmDialog
          title="Delete this plan?"
          description={`“${name}” and its posts that aren't scheduled or published will be deleted. Scheduled and published posts stay on your calendar.`}
          confirmLabel="Delete plan"
          onConfirm={() => remove.run({ id })}
          trigger={
            <Button variant="ghost" aria-label="Delete plan" loading={remove.pending}>
              <Trash2 />
            </Button>
          }
        />
      )}
    </>
  );
}
