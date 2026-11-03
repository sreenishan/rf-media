"use client";

import { useRouter } from "next/navigation";
import { Check, ChevronsUpDown, Plus } from "lucide-react";
import { toast } from "sonner";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { ROLE_LABELS, type Role } from "@/lib/permissions";
import { switchWorkspace } from "@/components/shell/actions";

export type WorkspaceOption = { id: string; name: string; role: string };

export function WorkspaceSwitcher({ workspaces, activeId }: { workspaces: WorkspaceOption[]; activeId: string }) {
  const router = useRouter();
  const active = workspaces.find((w) => w.id === activeId) ?? workspaces[0];
  return (
    <Menu>
      <MenuTrigger className="flex h-10 w-full items-center gap-2.5 rounded-lg px-2 text-left hover:bg-hover data-[state=open]:bg-hover">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-fg text-xs font-semibold text-white">
          {active?.name[0]?.toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-semibold text-fg">{active?.name}</span>
          <span className="block truncate text-[11px] text-muted">{ROLE_LABELS[(active?.role ?? "owner") as Role]?.label}</span>
        </span>
        <ChevronsUpDown className="size-4 shrink-0 text-faint" />
      </MenuTrigger>
      <MenuContent align="start" className="w-60">
        <MenuLabel>Workspaces</MenuLabel>
        {workspaces.map((w) => (
          <MenuItem
            key={w.id}
            onSelect={async () => {
              if (w.id === activeId) return;
              const r = await switchWorkspace(w.id);
              if (r.ok) {
                router.push("/app");
                router.refresh();
              } else toast.error(r.error);
            }}
          >
            <span className="flex size-5 items-center justify-center rounded bg-subtle text-[10px] font-semibold text-fg-2 ring-1 ring-border">{w.name[0]?.toUpperCase()}</span>
            <span className="flex-1 truncate">{w.name}</span>
            {w.id === activeId && <Check className="!text-primary" />}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem onSelect={() => router.push("/onboarding?new=1")}>
          <Plus /> New workspace
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
