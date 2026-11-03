"use client";

import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAction } from "@/components/use-action";
import { retryPublish } from "../content/actions";

export function RetryButton({ id }: { id: string }) {
  const retry = useAction(retryPublish);
  return (
    <Button size="sm" variant="secondary" loading={retry.pending} onClick={() => retry.run({ id })}>
      <RefreshCw /> Retry now
    </Button>
  );
}
