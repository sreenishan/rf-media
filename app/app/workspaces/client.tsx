"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { switchWorkspace } from "@/components/shell/actions";
import { usePendingReporter } from "@/components/nav-progress";
import { cn } from "@/lib/utils";

/** Switches to a workspace, then opens a page in it. Same-workspace links skip the switch. */
export function OpenInWorkspace({
  workspaceId,
  activeId,
  href,
  name,
  className,
  children,
}: {
  workspaceId: string;
  activeId: string;
  href: string;
  name: string;
  className?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  usePendingReporter(pending);
  return (
    <button
      type="button"
      disabled={pending}
      aria-busy={pending || undefined}
      className={cn("inline-flex items-center gap-1.5 disabled:opacity-70", className)}
      onClick={() =>
        startTransition(async () => {
          if (workspaceId !== activeId) {
            const r = await switchWorkspace(workspaceId);
            if (!r.ok) {
              toast.error(r.error);
              return;
            }
            toast.success(`Switched to ${name}`);
          }
          startTransition(() => {
            router.push(href);
            router.refresh();
          });
        })
      }
    >
      {pending && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}
