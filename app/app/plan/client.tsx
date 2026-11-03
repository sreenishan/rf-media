"use client";

import * as React from "react";
import { Check, CheckCheck, RefreshCw, RotateCcw, X, WandSparkles } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { useAction } from "@/components/use-action";
import { runAllAudits, updateRecommendation } from "../audit/actions";

type RecStatus = "new" | "accepted" | "completed" | "dismissed";

export function RecActions({ id, status, studioHref }: { id: string; status: string; studioHref: string | null }) {
  const update = useAction(updateRecommendation);
  // Remembers which button was pressed so only that one spins while the others are disabled.
  const [target, setTarget] = React.useState<RecStatus | null>(null);
  const set = (s: RecStatus) => {
    setTarget(s);
    update.run({ id, status: s });
  };
  const busy = (s: RecStatus) => update.pending && target === s;
  return (
    <div className="flex flex-wrap gap-2 lg:w-44 lg:flex-col">
      {status === "new" && (
        <Button size="sm" disabled={update.pending} loading={busy("accepted")} onClick={() => set("accepted")}>
          <Check /> Accept
        </Button>
      )}
      {(status === "new" || status === "accepted") && (
        <Button size="sm" variant={status === "accepted" ? "primary" : "secondary"} disabled={update.pending} loading={busy("completed")} onClick={() => set("completed")}>
          <CheckCheck /> Mark done
        </Button>
      )}
      {studioHref && (status === "new" || status === "accepted") && (
        <ButtonLink href={studioHref} size="sm" variant="secondary">
          <WandSparkles /> Create post
        </ButtonLink>
      )}
      {(status === "new" || status === "accepted") && (
        <Button size="sm" variant="ghost" disabled={update.pending} loading={busy("dismissed")} onClick={() => set("dismissed")}>
          <X /> Dismiss
        </Button>
      )}
      {(status === "completed" || status === "dismissed") && (
        <Button size="sm" variant="secondary" disabled={update.pending} loading={busy("new")} onClick={() => set("new")}>
          <RotateCcw /> Reopen
        </Button>
      )}
    </div>
  );
}

export function RefreshPlan({ primary }: { primary?: boolean }) {
  const run = useAction(runAllAudits);
  return (
    <Tooltip content="Runs a fresh audit on every connected account and adds any new, evidence-backed actions to this plan.">
      <Button variant={primary ? "primary" : "secondary"} loading={run.pending} onClick={() => run.run({})}>
        <RefreshCw /> {run.pending ? "Auditing accounts…" : "Run audits"}
      </Button>
    </Tooltip>
  );
}
