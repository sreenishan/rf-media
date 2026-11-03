"use client";

import { ClipboardCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAction } from "@/components/use-action";
import { runAuditAction } from "./actions";

export function RunAuditButton({ accountId, primary }: { accountId: string; primary?: boolean }) {
  const run = useAction(runAuditAction);
  return (
    <Button variant={primary ? "primary" : "secondary"} loading={run.pending} onClick={() => run.run({ accountId })}>
      <ClipboardCheck /> {run.pending ? "Analysing…" : "Run audit"}
    </Button>
  );
}
