"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { PanelLeftClose, PanelLeftOpen, Sparkles } from "lucide-react";
import { NAV } from "@/components/shell/nav";
import { LogoMark } from "@/components/logo";
import { WorkspaceSwitcher, type WorkspaceOption } from "@/components/shell/workspace-switcher";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export type SidebarProps = {
  workspaces: WorkspaceOption[];
  activeWorkspaceId: string;
  trial: { daysLeft: number } | null;
  readOnly: boolean;
  badges: Record<string, number>;
};

function isActive(pathname: string, href: string) {
  return href === "/app" ? pathname === "/app" : pathname === href || pathname.startsWith(href + "/");
}

export function SidebarNav({ collapsed, badges, onNavigate }: { collapsed: boolean; badges: Record<string, number>; onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-3 scrollbar-thin" aria-label="Main">
      {NAV.map((group, gi) => (
        <div key={gi}>
          {group.label && !collapsed && <p className="mb-1 px-2 text-[11px] font-medium tracking-wide text-faint uppercase">{group.label}</p>}
          {group.label && collapsed && <div className="mx-2 mb-2 h-px bg-border" />}
          <ul className="space-y-0.5">
            {group.items.map((item) => {
              const active = isActive(pathname, item.href);
              const badge = badges[item.href];
              const link = (
                <Link
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "group flex h-8 items-center gap-2.5 rounded-md px-2 text-[13.5px] font-medium transition-colors",
                    active ? "bg-surface text-fg shadow-[var(--shadow-card)] ring-1 ring-border" : "text-fg-2 hover:bg-hover hover:text-fg",
                    collapsed && "justify-center px-0",
                  )}
                >
                  <item.icon className={cn("size-4 shrink-0", active ? "text-primary" : "text-muted group-hover:text-fg-2")} />
                  {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
                  {!collapsed && badge ? (
                    <span className="rounded-full bg-primary-soft px-1.5 text-[11px] font-semibold text-primary tabular">{badge}</span>
                  ) : null}
                </Link>
              );
              return (
                <li key={item.href}>
                  {collapsed ? (
                    <Tooltip content={item.label} side="right">
                      {link}
                    </Tooltip>
                  ) : (
                    link
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function Sidebar({ workspaces, activeWorkspaceId, trial, readOnly, badges }: SidebarProps) {
  const [collapsed, setCollapsed] = React.useState(false);
  React.useEffect(() => {
    try {
      setCollapsed(localStorage.getItem("rf_sidebar") === "1");
    } catch {}
  }, []);
  const toggle = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem("rf_sidebar", c ? "0" : "1");
      } catch {}
      return !c;
    });
  };
  return (
    <aside
      className={cn(
        "sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-border bg-bg transition-[width] duration-200 lg:flex print:hidden",
        collapsed ? "w-[60px]" : "w-[248px]",
      )}
    >
      <div className={cn("flex h-14 items-center gap-2 px-3", collapsed && "justify-center")}>
        {collapsed ? (
          <LogoMark />
        ) : (
          <WorkspaceSwitcher workspaces={workspaces} activeId={activeWorkspaceId} />
        )}
      </div>
      <SidebarNav collapsed={collapsed} badges={badges} />
      <div className="space-y-2 border-t border-border p-3">
        {!collapsed && (trial || readOnly) && (
          <Link
            href="/app/billing"
            className={cn(
              "block rounded-lg border p-3 text-xs transition-colors",
              readOnly ? "border-danger/20 bg-danger-soft text-danger" : "border-border bg-surface text-fg-2 hover:border-border-strong",
            )}
          >
            <span className="flex items-center gap-1.5 font-medium text-fg">
              <Sparkles className="size-3.5 text-primary" />
              {readOnly ? "Plan inactive" : `Trial · ${trial!.daysLeft} days left`}
            </span>
            <span className="mt-0.5 block text-muted">{readOnly ? "Update billing to keep publishing." : "Choose a plan any time."}</span>
          </Link>
        )}
        <button
          type="button"
          onClick={toggle}
          className={cn("flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] text-muted hover:bg-hover hover:text-fg", collapsed && "justify-center")}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
          {!collapsed && "Collapse"}
        </button>
      </div>
    </aside>
  );
}
