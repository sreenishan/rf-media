"use client";

import { useTransition } from "react";
import { CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { markNotificationsRead } from "@/components/shell/actions";

export function MarkAllRead() {
  const [pending, start] = useTransition();
  return (
    <Button variant="secondary" loading={pending} onClick={() => start(async () => void (await markNotificationsRead()))}>
      <CheckCheck /> Mark all read
    </Button>
  );
}

export function MarkRead({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="link"
      size="sm"
      className="text-muted hover:text-fg"
      disabled={pending}
      onClick={() => start(async () => void (await markNotificationsRead([id])))}
    >
      Mark read
    </Button>
  );
}
