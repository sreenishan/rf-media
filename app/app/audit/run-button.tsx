"use client";

import { ClipboardCheck, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAction } from "@/components/use-action";
import { runAccountReport, runAuditAction } from "./actions";

export function RunAuditButton({ accountId, primary }: { accountId: string; primary?: boolean }) {
  const run = useAction(runAuditAction);
  return (
    <Button variant={primary ? "primary" : "secondary"} loading={run.pending} onClick={() => run.run({ accountId })}>
      <ClipboardCheck /> {run.pending ? "Analysing…" : "Run audit"}
    </Button>
  );
}

export function AccountReportButton({ accountId, primary, label }: { accountId: string; primary?: boolean; label: string }) {
  const run = useAction(runAccountReport);
  return (
    <Button variant={primary ? "primary" : "secondary"} loading={run.pending} onClick={() => run.run({ accountId })}>
      <Sparkles /> {run.pending ? "Analysing… (up to a minute)" : label}
    </Button>
  );
}
