"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as Popover from "@radix-ui/react-popover";
import { Bell, Menu as MenuIcon, Search, LogOut, User, Settings, CreditCard, LifeBuoy, X, CornerDownLeft, FileText } from "lucide-react";
import { ALL_NAV_ITEMS, titleFor } from "@/components/shell/nav";
import { SidebarNav } from "@/components/shell/sidebar";
import { WorkspaceSwitcher, type WorkspaceOption } from "@/components/shell/workspace-switcher";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Avatar, Kbd } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { markNotificationsRead, searchWorkspace } from "@/components/shell/actions";
import { signOut } from "@/app/(auth)/actions";
import { cn, relativeTime } from "@/lib/utils";

export type NotificationItem = { id: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string };

export function Topbar({
  user,
  notifications,
  unread,
  workspaces,
  activeWorkspaceId,
  badges,
}: {
  user: { name: string; email: string };
  notifications: NotificationItem[];
  unread: number;
  workspaces: WorkspaceOption[];
  activeWorkspaceId: string;
  badges: Record<string, number>;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [searchOpen, setSearchOpen] = React.useState(false);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <header className="sticky top-0 z-30 flex h-14 print:hidden items-center gap-3 border-b border-border bg-bg/85 px-4 backdrop-blur-md sm:px-6">
      {/* Mobile navigation */}
      <DialogPrimitive.Root open={mobileOpen} onOpenChange={setMobileOpen}>
        <DialogPrimitive.Trigger asChild>
          <Button variant="ghost" size="icon-sm" className="lg:hidden" aria-label="Open navigation">
            <MenuIcon />
          </Button>
        </DialogPrimitive.Trigger>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-zinc-950/30 animate-fade-in lg:hidden" />
          <DialogPrimitive.Content className="fixed inset-y-0 left-0 z-50 flex w-[280px] flex-col border-r border-border bg-bg shadow-[var(--shadow-pop)] lg:hidden">
            <DialogPrimitive.Title className="sr-only">Navigation</DialogPrimitive.Title>
            <div className="flex h-14 items-center gap-2 px-3">
              <WorkspaceSwitcher workspaces={workspaces} activeId={activeWorkspaceId} />
              <DialogPrimitive.Close className="rounded-md p-1.5 text-muted hover:bg-hover" aria-label="Close navigation">
                <X className="size-4" />
              </DialogPrimitive.Close>
            </div>
            <SidebarNav collapsed={false} badges={badges} onNavigate={() => setMobileOpen(false)} />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      <p className="truncate text-sm font-medium text-fg lg:hidden">{titleFor(pathname)}</p>

      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        className="ml-auto hidden h-8 w-full max-w-xs items-center gap-2 rounded-lg border border-border bg-surface px-2.5 text-[13px] text-faint shadow-[var(--shadow-card)] hover:border-border-strong sm:flex lg:ml-0"
      >
        <Search className="size-4" />
        <span className="flex-1 text-left">Search or jump to…</span>
        <Kbd>Ctrl K</Kbd>
      </button>
      <Button variant="ghost" size="icon-sm" className="ml-auto sm:hidden" aria-label="Search" onClick={() => setSearchOpen(true)}>
        <Search />
      </Button>

      <div className="flex items-center gap-1 sm:ml-auto">
        <Notifications items={notifications} unread={unread} />
        <Menu>
          <MenuTrigger className="ml-1 rounded-full focus-visible:outline-2" aria-label="Account menu">
            <Avatar name={user.name} />
          </MenuTrigger>
          <MenuContent className="w-60">
            <div className="px-2 py-1.5">
              <p className="truncate text-sm font-medium">{user.name}</p>
              <p className="truncate text-xs text-muted">{user.email}</p>
            </div>
            <MenuSeparator />
            <MenuItem asChild>
              <Link href="/app/settings?tab=profile">
                <User /> Profile
              </Link>
            </MenuItem>
            <MenuItem asChild>
              <Link href="/app/settings">
                <Settings /> Workspace settings
              </Link>
            </MenuItem>
            <MenuItem asChild>
              <Link href="/app/billing">
                <CreditCard /> Billing & usage
              </Link>
            </MenuItem>
            <MenuItem asChild>
              <Link href="/app/help">
                <LifeBuoy /> Help & support
              </Link>
            </MenuItem>
            <MenuSeparator />
            <MenuItem onSelect={() => signOut()}>
              <LogOut /> Sign out
            </MenuItem>
          </MenuContent>
        </Menu>
      </div>

      <CommandPalette open={searchOpen} onOpenChange={setSearchOpen} />
    </header>
  );
}

function Notifications({ items, unread }: { items: NotificationItem[]; unread: number }) {
  const router = useRouter();
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button variant="ghost" size="icon-sm" className="relative" aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`}>
          <Bell />
          {unread > 0 && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary ring-2 ring-bg" />}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} className="z-50 w-[min(360px,calc(100vw-2rem))] rounded-xl border border-border bg-surface shadow-[var(--shadow-pop)] animate-fade-in">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <p className="text-sm font-semibold">Notifications</p>
            {unread > 0 && (
              <button className="text-xs font-medium text-primary hover:underline" onClick={() => markNotificationsRead()}>
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto scrollbar-thin">
            {items.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-muted">You're all caught up.</p>
            ) : (
              items.map((n) => (
                <button
                  key={n.id}
                  className="flex w-full gap-3 border-b border-border px-4 py-3 text-left last:border-0 hover:bg-subtle"
                  onClick={async () => {
                    if (!n.readAt) await markNotificationsRead([n.id]);
                    if (n.link) router.push(n.link);
                  }}
                >
                  <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-primary")} />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-fg">{n.title}</span>
                    {n.body && <span className="mt-0.5 block text-xs text-muted line-clamp-2">{n.body}</span>}
                    <span className="mt-1 block text-[11px] text-faint">{relativeTime(n.createdAt)}</span>
                  </span>
                </button>
              ))
            )}
          </div>
          <div className="border-t border-border px-4 py-2.5">
            <Link href="/app/notifications" className="text-xs font-medium text-primary hover:underline">
              View all notifications
            </Link>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

type Result = { type: string; label: string; href: string; meta: string };

function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<Result[]>([]);
  const [index, setIndex] = React.useState(0);

  React.useEffect(() => {
    if (!open) {
      setQuery("");
      setResults([]);
    }
  }, [open]);

  React.useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return setResults([]);
    const t = setTimeout(async () => setResults(await searchWorkspace(q)), 200);
    return () => clearTimeout(t);
  }, [query]);

  const pages = ALL_NAV_ITEMS.filter((i) => {
    const q = query.toLowerCase().trim();
    return !q || `${i.label} ${i.description} ${i.keywords ?? ""}`.toLowerCase().includes(q);
  }).map((i) => ({ type: "Page", label: i.label, href: i.href, meta: i.description, icon: i.icon }));

  const all: (Result & { icon?: React.ComponentType<{ className?: string }> })[] = [...pages.slice(0, query ? 8 : 6), ...results];
  React.useEffect(() => setIndex(0), [query, results.length]);

  const go = (href: string) => {
    onOpenChange(false);
    router.push(href);
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-zinc-950/30 backdrop-blur-[2px] animate-fade-in" />
        <DialogPrimitive.Content className="fixed top-[12vh] left-1/2 z-50 w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-surface shadow-[var(--shadow-pop)] animate-fade-in">
          <DialogPrimitive.Title className="sr-only">Search</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">Search pages, content, campaigns and leads</DialogPrimitive.Description>
          <div className="flex items-center gap-2.5 border-b border-border px-4">
            <Search className="size-4 text-faint" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setIndex((i) => Math.min(i + 1, all.length - 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setIndex((i) => Math.max(i - 1, 0));
                } else if (e.key === "Enter" && all[index]) {
                  go(all[index].href);
                }
              }}
              placeholder="Search pages, posts, campaigns…"
              className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
              aria-label="Search"
            />
            <Kbd>Esc</Kbd>
          </div>
          <ul className="max-h-[50vh] overflow-y-auto p-2 scrollbar-thin" role="listbox">
            {all.length === 0 && <li className="px-3 py-8 text-center text-sm text-muted">No results for “{query}”.</li>}
            {all.map((r, i) => {
              const Icon = r.icon ?? FileText;
              return (
                <li key={`${r.type}-${r.href}-${i}`} role="option" aria-selected={i === index}>
                  <button
                    onMouseEnter={() => setIndex(i)}
                    onClick={() => go(r.href)}
                    className={cn("flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left", i === index && "bg-hover")}
                  >
                    <Icon className="size-4 shrink-0 text-muted" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-fg">{r.label}</span>
                      {r.meta && <span className="block truncate text-xs text-muted">{r.meta}</span>}
                    </span>
                    <span className="text-[11px] text-faint">{r.type}</span>
                    {i === index && <CornerDownLeft className="size-3.5 text-faint" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
