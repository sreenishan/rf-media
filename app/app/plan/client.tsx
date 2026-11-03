"use client";

import { useRouter } from "next/navigation";
import { Check, CheckCheck, RefreshCw, RotateCcw, X, WandSparkles } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { useAction } from "@/components/use-action";
import { runAllAudits, updateRecommendation } from "../audit/actions";

export function RecActions({ id, status, studioHref }: { id: string; status: string; studioHref: string | null }) {
  const router = useRouter();
  const update = useAction(updateRecommendation, { onSuccess: () => router.refresh() });
  const set = (s: "new" | "accepted" | "completed" | "dismissed") => update.run({ id, status: s });
  return (
    <div className="flex flex-wrap gap-2 lg:w-44 lg:flex-col">
      {status === "new" && (
        <Button size="sm" loading={update.pending} onClick={() => set("accepted")}>
          <Check /> Accept
        </Button>
      )}
      {(status === "new" || status === "accepted") && (
        <Button size="sm" variant={status === "accepted" ? "primary" : "secondary"} onClick={() => set("completed")}>
          <CheckCheck /> Mark done
        </Button>
      )}
      {studioHref && (status === "new" || status === "accepted") && (
        <ButtonLink href={studioHref} size="sm" variant="secondary">
          <WandSparkles /> Create post
        </ButtonLink>
      )}
      {(status === "new" || status === "accepted") && (
        <Button size="sm" variant="ghost" onClick={() => set("dismissed")}>
          <X /> Dismiss
        </Button>
      )}
      {(status === "completed" || status === "dismissed") && (
        <Button size="sm" variant="secondary" onClick={() => set("new")}>
          <RotateCcw /> Reopen
        </Button>
      )}
    </div>
  );
}

export function RefreshPlan() {
  const router = useRouter();
  const run = useAction(runAllAudits, { onSuccess: () => router.refresh() });
  return (
    <Button variant="secondary" loading={run.pending} onClick={() => run.run({})}>
      <RefreshCw /> Refresh from latest data
    </Button>
  );
}
