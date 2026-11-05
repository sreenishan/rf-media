"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronsUpDown, LayoutGrid, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/tooltip";
import { usePendingReporter } from "@/components/nav-progress";
import { ROLE_LABELS, type Role } from "@/lib/permissions";
import { switchWorkspace } from "@/components/shell/actions";
import { cn } from "@/lib/utils";

export type WorkspaceOption = { id: string; name: string; role: string };

/** `compact` renders only the workspace initial (for the collapsed sidebar rail). */
export function WorkspaceSwitcher({ workspaces, activeId, compact }: { workspaces: WorkspaceOption[]; activeId: string; compact?: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  usePendingReporter(pending);
  const active = workspaces.find((w) => w.id === activeId) ?? workspaces[0];
  const roleLabel = (role: string) => ROLE_LABELS[role as Role]?.label;

  const trigger = compact ? (
    <MenuTrigger
      disabled={pending}
      aria-busy={pending || undefined}
      aria-label={`Switch workspace (current: ${active?.name ?? ""})`}
      className="flex size-8 shrink-0 items-center justify-center rounded-md bg-fg bg-brand-gradient text-xs font-semibold text-white shadow-[var(--shadow-primary)] hover:opacity-90 disabled:opacity-70 data-[state=open]:ring-2 data-[state=open]:ring-primary/30"
    >
      {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : active?.name[0]?.toUpperCase()}
    </MenuTrigger>
  ) : (
    <MenuTrigger
      disabled={pending}
      aria-busy={pending || undefined}
      className="flex h-10 w-full min-w-0 items-center gap-2.5 rounded-lg px-2 text-left hover:bg-hover disabled:opacity-80 data-[state=open]:bg-hover"
    >
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-fg bg-brand-gradient text-xs font-semibold text-white shadow-[var(--shadow-primary)]">
        {active?.name[0]?.toUpperCase()}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-semibold text-fg">{active?.name}</span>
        <span className="block truncate text-[11px] text-muted">{pending ? "Switching…" : roleLabel(active?.role ?? "owner")}</span>
      </span>
      {pending ? <Loader2 className="size-4 shrink-0 animate-spin text-muted" aria-hidden /> : <ChevronsUpDown className="size-4 shrink-0 text-faint" />}
    </MenuTrigger>
  );

  return (
    <Menu>
      {compact ? (
        <Tooltip side="right" content={`${active?.name ?? "Workspace"} · Switch workspace`}>
          {trigger}
        </Tooltip>
      ) : (
        trigger
      )}
      <MenuContent align="start" className="w-64">
        <MenuLabel>Workspaces</MenuLabel>
        {workspaces.map((w) => (
          <MenuItem
            key={w.id}
            onSelect={() => {
              if (w.id === activeId) return;
              startTransition(async () => {
                const r = await switchWorkspace(w.id);
                if (r.ok) {
                  toast.success(`Switched to ${w.name}`);
                  // Updates after an await need their own transition to keep the pending state.
                  startTransition(() => {
                    router.push("/app");
                    router.refresh();
                  });
                } else toast.error(r.error);
              });
            }}
          >
            <span className="flex size-5 shrink-0 items-center justify-center rounded bg-subtle text-[10px] font-semibold text-fg-2 ring-1 ring-border">{w.name[0]?.toUpperCase()}</span>
            <span className="min-w-0 flex-1 truncate">{w.name}</span>
            <span className={cn("shrink-0 text-[11px] text-muted", w.id !== activeId && "mr-6")}>{roleLabel(w.role)}</span>
            {w.id === activeId && <Check className="!text-primary" />}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem onSelect={() => router.push("/app/workspaces")}>
          <LayoutGrid /> All workspaces
        </MenuItem>
        <MenuItem onSelect={() => router.push("/onboarding?new=1")}>
          <Plus /> New workspace
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
