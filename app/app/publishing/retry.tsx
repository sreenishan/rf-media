"use client";

import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAction } from "@/components/use-action";
import { retryPublish } from "../content/actions";

export function RetryButton({ id }: { id: string }) {
  const router = useRouter();
  const retry = useAction(retryPublish, { onSuccess: () => router.refresh() });
  return (
    <Button size="sm" variant="secondary" loading={retry.pending} onClick={() => retry.run({ id })}>
      <RefreshCw /> Retry now
    </Button>
  );
}
