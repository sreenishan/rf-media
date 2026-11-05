"use client";

import * as React from "react";
import { NavLink as Link } from "@/components/nav-progress";
import { usePathname } from "next/navigation";
import { ArrowRight, Clock, PanelLeftClose, PanelLeftOpen, Sparkles, TriangleAlert } from "lucide-react";
import { ALL_NAV_ITEMS, NAV } from "@/components/shell/nav";
import { WorkspaceSwitcher, type WorkspaceOption } from "@/components/shell/workspace-switcher";
import { Tooltip } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type SidebarProps = {
  workspaces: WorkspaceOption[];
  activeWorkspaceId: string;
  trial: { daysLeft: number } | null;
  readOnly: boolean;
  badges: Record<string, number>;
};

function matches(pathname: string, href: string) {
  return href === "/app" ? pathname === "/app" : pathname === href || pathname.startsWith(href + "/");
}

/** Active when it's the most specific match, so "/app/studio/plan" highlights Content plans, not AI studio too. */
function isActive(pathname: string, href: string) {
  return matches(pathname, href) && !ALL_NAV_ITEMS.some((n) => n.href !== href && n.href.startsWith(href + "/") && matches(pathname, n.href));
}

/** Count badges: a to-do (waiting for review) and a problem (failed to publish) must not look the same. */
const BADGES: Record<string, { cls: string; activeCls: string; dot: string; label: (n: number) => string }> = {
  "/app/approvals": { cls: "bg-primary-soft text-primary", activeCls: "bg-primary text-primary-fg", dot: "bg-primary", label: (n) => `${n} waiting for review` },
  "/app/publishing": { cls: "bg-danger-soft text-danger", activeCls: "bg-red-600 text-white", dot: "bg-danger", label: (n) => `${n} failed to publish` },
};
const DEFAULT_BADGE = { cls: "bg-primary-soft text-primary", activeCls: "bg-primary text-primary-fg", dot: "bg-primary", label: (n: number) => `${n} new` };

// Height of the bottom fade, so an auto-revealed active item isn't left underneath it.
const FADE_PX = 40;

export function SidebarNav({
  collapsed,
  badges,
  onNavigate,
  variant = "sidebar",
}: {
  collapsed: boolean;
  badges: Record<string, number>;
  onNavigate?: () => void;
  variant?: "sidebar" | "drawer";
}) {
  const pathname = usePathname();
  const navRef = React.useRef<HTMLElement>(null);
  const [canScrollDown, setCanScrollDown] = React.useState(false);
  const drawer = variant === "drawer";

  const updateFade = React.useCallback(() => {
    const nav = navRef.current;
    if (nav) setCanScrollDown(nav.scrollHeight - nav.scrollTop - nav.clientHeight > 4);
  }, []);

  React.useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    updateFade();
    const ro = new ResizeObserver(updateFade);
    ro.observe(nav);
    if (nav.firstElementChild) ro.observe(nav.firstElementChild);
    return () => ro.disconnect();
  }, [updateFade]);

  // Keep the current page visible: scroll the nav (never the page) by the smallest amount, and only if it's out of view.
  React.useEffect(() => {
    const nav = navRef.current;
    const el = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !el) return;
    const n = nav.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const top = n.top + 8;
    const bottom = n.bottom - FADE_PX;
    if (r.top < top) nav.scrollTop -= top - r.top;
    else if (r.bottom > bottom) nav.scrollTop += r.bottom - bottom;
  }, [pathname, collapsed]);

  return (
    <div className="relative min-h-0 flex-1">
      <nav ref={navRef} onScroll={updateFade} className="h-full overflow-y-auto px-3 pt-1 pb-3 scrollbar-thin" aria-label="Main">
        <div className="space-y-4">
          {NAV.map((group, gi) => (
            <div key={gi}>
              {group.label && !collapsed && <p className="mb-1.5 px-2.5 text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">{group.label}</p>}
              {group.label && collapsed && <div className="mx-2 mb-2 h-px bg-border" />}
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const active = isActive(pathname, item.href);
                  const badge = badges[item.href];
                  const tone = BADGES[item.href] ?? DEFAULT_BADGE;
                  const badgeLabel = badge ? tone.label(badge) : null;
                  const link = (
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "group relative flex items-center rounded-lg px-2.5 font-medium transition-colors",
                        drawer ? "h-10 gap-3 text-[15px]" : "h-8 gap-2.5 text-[13.5px]",
                        active ? "bg-gradient-to-r from-primary-soft to-primary-soft/40 text-primary" : "text-fg-2 hover:bg-subtle hover:text-fg",
                        collapsed && "justify-center px-0",
                      )}
                    >
                      {active && !collapsed && <span className={cn("absolute -left-3 w-[3px] rounded-r-full bg-primary", drawer ? "top-2 bottom-2" : "top-1.5 bottom-1.5")} aria-hidden />}
                      <item.icon className={cn("size-4 shrink-0", active ? "text-primary" : "text-muted group-hover:text-fg-2")} />
                      {collapsed ? (
                        <>
                          <span className="sr-only">
                            {item.label}
                            {badgeLabel && `, ${badgeLabel}`}
                          </span>
                          {badge ? <span aria-hidden className={cn("absolute top-1 right-2.5 size-2 rounded-full ring-2 ring-surface", tone.dot)} /> : null}
                        </>
                      ) : (
                        <span className="flex-1 truncate">{item.label}</span>
                      )}
                      {!collapsed && badge ? (
                        <>
                          <span aria-hidden className={cn("min-w-5 rounded-full px-1.5 text-center text-[11px] leading-5 font-semibold tabular", active ? tone.activeCls : tone.cls)}>
                            {badge}
                          </span>
                          <span className="sr-only">, {badgeLabel}</span>
                        </>
                      ) : null}
                    </Link>
                  );
                  return (
                    <li key={item.href}>
                      {collapsed ? (
                        <Tooltip content={badgeLabel ? `${item.label} · ${badgeLabel}` : item.label} side="right">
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
        </div>
      </nav>
      {canScrollDown && <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-surface to-transparent" />}
    </div>
  );
}

/** Trial / plan status link to billing. Shared by the desktop sidebar footer and the mobile drawer. */
export function PlanStatus({
  trial,
  readOnly,
  collapsed = false,
  onNavigate,
  className,
}: {
  trial: { daysLeft: number } | null;
  readOnly: boolean;
  collapsed?: boolean;
  onNavigate?: () => void;
  className?: string;
}) {
  if (!readOnly && !trial) return null;
  const n = trial?.daysLeft ?? 0;
  const urgent = !readOnly && n <= 3;
  const tone = readOnly ? "danger" : urgent ? "warning" : "trial";
  const Icon = readOnly ? TriangleAlert : urgent ? Clock : Sparkles;
  const title = readOnly ? "Plan inactive" : n === 0 ? "Trial ends today" : `Free trial · ${n} ${n === 1 ? "day" : "days"} left`;
  const action = readOnly ? "Update billing to keep publishing" : urgent ? "Choose a plan to keep publishing" : "Choose a plan";
  const toneCls = {
    danger: "border-danger/20 bg-danger-soft hover:border-danger/35",
    warning: "border-warning/25 bg-warning-soft hover:border-warning/40",
    trial: "border-primary/15 bg-gradient-to-br from-primary-soft to-surface hover:border-primary/30",
  }[tone];
  const iconCls = { danger: "text-danger", warning: "text-warning", trial: "text-primary" }[tone];
  const actionCls = { danger: "text-danger", warning: "text-warning", trial: "text-primary" }[tone];

  if (collapsed) {
    return (
      <Tooltip side="right" content={`${title}. ${action}.`}>
        <Link
          href="/app/billing"
          onClick={onNavigate}
          aria-label={`${title}. ${action}.`}
          className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg border transition-colors", toneCls, className)}
        >
          <Icon className={cn("size-4", iconCls)} />
        </Link>
      </Tooltip>
    );
  }

  return (
    <Link
      href="/app/billing"
      onClick={onNavigate}
      className={cn("flex min-w-0 flex-1 items-start gap-2 rounded-lg border px-2.5 py-1.5 text-xs leading-snug transition-colors", toneCls, className)}
    >
      <Icon className={cn("mt-px size-3.5 shrink-0", iconCls)} />
      <span className="min-w-0">
        <span className="block font-medium text-fg">{title}</span>
        <span className={cn("mt-0.5 block font-medium", actionCls)}>
          {action}
          <ArrowRight className="ml-1 inline size-3 align-[-2px]" aria-hidden />
        </span>
      </span>
    </Link>
  );
}

export function Sidebar({ workspaces, activeWorkspaceId, trial, readOnly, badges }: SidebarProps) {
  const [collapsed, setCollapsed] = React.useState(false);
  // The width transition is switched on only after the stored preference has been painted,
  // so restoring a collapsed sidebar on page load doesn't animate.
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    try {
      setCollapsed(localStorage.getItem("rf_sidebar") === "1");
    } catch {}
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setReady(true));
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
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
        "sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-border bg-surface lg:flex print:hidden",
        ready && "transition-[width] duration-200 motion-reduce:transition-none",
        collapsed ? "w-[60px]" : "w-[248px]",
      )}
    >
      <div className={cn("flex h-14 shrink-0 items-center gap-2 px-3", collapsed && "justify-center")}>
        <WorkspaceSwitcher workspaces={workspaces} activeId={activeWorkspaceId} compact={collapsed} />
      </div>
      <SidebarNav collapsed={collapsed} badges={badges} />
      <div className={cn("flex shrink-0 items-center gap-1.5 border-t border-border p-2", collapsed && "flex-col")}>
        <PlanStatus trial={trial} readOnly={readOnly} collapsed={collapsed} />
        <Tooltip side="right" content={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
          <Button variant="ghost" size="icon-sm" onClick={toggle} className="shrink-0 text-muted" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </Button>
        </Tooltip>
      </div>
    </aside>
  );
}
