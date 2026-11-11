"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as Popover from "@radix-ui/react-popover";
import {
  Bell,
  BellOff,
  Search,
  LogOut,
  User,
  Settings,
  CreditCard,
  LifeBuoy,
  X,
  CornerDownLeft,
  FileText,
  Link2,
  IndianRupee,
  Loader2,
  PenLine,
  ImageIcon,
  Clapperboard,
} from "lucide-react";
import { ALL_NAV_ITEMS, titleFor } from "@/components/shell/nav";
import { PlanStatus, SidebarNav } from "@/components/shell/sidebar";
import { WorkspaceSwitcher, type WorkspaceOption } from "@/components/shell/workspace-switcher";
import { LogoMark } from "@/components/logo";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Avatar, Kbd } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { useNavigate, usePendingReporter } from "@/components/nav-progress";
import { useMobileNav } from "@/components/shell/mobile-nav";
import { markNotificationsRead, searchWorkspace } from "@/components/shell/actions";
import { signOut } from "@/app/(auth)/actions";
import { statusMeta } from "@/lib/content";
import { cn, relativeTime } from "@/lib/utils";
import { ThemeSwitcher, ThemeToggle } from "@/components/theme";

export type NotificationItem = { id: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string };

export function Topbar({
  user,
  notifications,
  unread,
  workspaces,
  activeWorkspaceId,
  badges,
  trial = null,
  readOnly = false,
}: {
  user: { name: string; email: string };
  notifications: NotificationItem[];
  unread: number;
  workspaces: WorkspaceOption[];
  activeWorkspaceId: string;
  badges: Record<string, number>;
  trial?: { daysLeft: number } | null;
  readOnly?: boolean;
}) {
  const pathname = usePathname();
  // Opened by "More" in the bottom tab bar (below lg).
  const { open: mobileOpen, setOpen: setMobileOpen } = useMobileNav();
  const [searchOpen, setSearchOpen] = React.useState(false);
  // "Ctrl K" everywhere until mounted, then "⌘ K" on Apple devices (the handler accepts both).
  const [shortcut, setShortcut] = React.useState("Ctrl K");

  React.useEffect(() => {
    if (/Mac|iPhone|iPad/.test(navigator.userAgent)) setShortcut("⌘ K");
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Phones: like iOS large titles, the bar shows the page title only once the page's own heading scrolls away.
  const [scrolled, setScrolled] = React.useState(false);
  React.useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 64);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [pathname]);

  // Close the drawer after any navigation, including a workspace switch while already on /app.
  React.useEffect(() => setMobileOpen(false), [pathname, activeWorkspaceId, setMobileOpen]);

  return (
    <header className="sticky top-0 z-30 flex h-[calc(3.5rem+env(safe-area-inset-top))] items-center gap-3 border-b border-border bg-bg/85 px-4 pt-[env(safe-area-inset-top)] backdrop-blur-md sm:px-6 print:hidden">
      {/* Full navigation drawer for phones and tablets */}
      <DialogPrimitive.Root open={mobileOpen} onOpenChange={setMobileOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-zinc-950/30 animate-fade-in lg:hidden" />
          <DialogPrimitive.Content
            aria-describedby={undefined}
            className="fixed inset-y-0 left-0 z-50 flex w-[280px] max-w-[85vw] flex-col border-r border-border bg-surface shadow-[var(--shadow-pop)] animate-slide-in-left motion-reduce:animate-none lg:hidden"
          >
            <DialogPrimitive.Title className="sr-only">Navigation</DialogPrimitive.Title>
            <div className="flex h-14 shrink-0 items-center gap-2 pr-2 pl-3">
              <div className="min-w-0 flex-1">
                <WorkspaceSwitcher workspaces={workspaces} activeId={activeWorkspaceId} />
              </div>
              <span aria-hidden className="mx-1 h-6 w-px shrink-0 bg-border" />
              <DialogPrimitive.Close asChild>
                <Button variant="ghost" size="icon" className="shrink-0 text-muted" aria-label="Close navigation">
                  <X />
                </Button>
              </DialogPrimitive.Close>
            </div>
            <SidebarNav collapsed={false} badges={badges} variant="drawer" onNavigate={() => setMobileOpen(false)} />
            {(trial || readOnly) && (
              <div className="flex shrink-0 border-t border-border p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
                <PlanStatus trial={trial} readOnly={readOnly} onNavigate={() => setMobileOpen(false)} />
              </div>
            )}
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      <div className="relative flex h-full min-w-0 flex-1 items-center lg:hidden">
        <Link href="/app" aria-label="Dashboard" className={cn("transition-opacity duration-200", scrolled && "pointer-events-none opacity-0")}>
          <LogoMark />
        </Link>
        <p
          aria-hidden={!scrolled}
          className={cn(
            "absolute inset-y-0 left-0 flex max-w-full items-center truncate text-[15px] font-semibold tracking-tight text-fg transition-[opacity,transform] duration-200",
            scrolled ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-1 opacity-0",
          )}
        >
          {titleFor(pathname)}
        </p>
      </div>

      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        aria-keyshortcuts="Control+K Meta+K"
        className="group ml-auto hidden h-9 w-full max-w-sm items-center gap-2 rounded-lg border border-border bg-surface px-3 text-[13px] text-muted shadow-[var(--shadow-card)] transition-colors hover:border-border-strong hover:text-fg-2 sm:flex lg:ml-0"
      >
        <Search className="size-4 text-faint" />
        <span className="flex-1 text-left">Search or jump to…</span>
        <Kbd>{shortcut}</Kbd>
      </button>
      <Button variant="ghost" size="icon" className="ml-auto shrink-0 sm:hidden" aria-label="Search" onClick={() => setSearchOpen(true)}>
        <Search />
      </Button>

      <div className="flex shrink-0 items-center gap-1.5 sm:ml-auto">
        <ThemeToggle />
        <Notifications items={notifications} unread={unread} />
        <Menu>
          <MenuTrigger className="ml-0.5 rounded-full focus-visible:outline-2" aria-label="Account menu">
            <Avatar name={user.name} />
          </MenuTrigger>
          <MenuContent className="w-60">
            <div className="px-2 py-1.5">
              <p className="truncate text-sm font-medium">{user.name}</p>
              <p className="truncate text-xs text-muted">{user.email}</p>
            </div>
            <div className="flex items-center justify-between gap-2 px-2 py-1.5">
              <span className="text-xs text-muted">Theme</span>
              <ThemeSwitcher compact />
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
                <CreditCard /> Plan & billing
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
  const pathname = usePathname();
  const navigate = useNavigate();
  const [open, setOpen] = React.useState(false);
  const [opening, startOpening] = React.useTransition();
  const [marking, startMarking] = React.useTransition();
  usePendingReporter(opening);

  // Safety net: never leave the popover covering the page we just moved to.
  React.useEffect(() => setOpen(false), [pathname]);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button variant="ghost" size="icon" className="relative lg:size-8" aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`}>
          <Bell />
          {unread > 0 && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary ring-2 ring-bg" />}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          collisionPadding={12}
          className="z-50 w-[min(360px,calc(100vw-1.5rem))] rounded-xl border border-border bg-surface shadow-[var(--shadow-pop)] animate-fade-in"
        >
          <div className="flex items-center justify-between gap-3 border-b border-border py-2.5 pr-2 pl-4">
            <p className="py-0.5 text-sm font-semibold">Notifications</p>
            {unread > 0 && (
              <Button
                variant="ghost"
                size="sm"
                loading={marking}
                onClick={() => startMarking(async () => void (await markNotificationsRead()))}
                className="h-7 px-2 text-xs text-primary hover:text-primary-hover"
              >
                {marking ? "Marking…" : "Mark all read"}
              </Button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto scrollbar-thin">
            {items.length === 0 ? (
              <div className="flex flex-col items-center px-4 py-10 text-center">
                <span className="mb-2.5 flex size-8 items-center justify-center rounded-lg bg-subtle text-muted">
                  <BellOff className="size-4" />
                </span>
                <p className="text-sm text-muted">You're all caught up.</p>
              </div>
            ) : (
              items.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  className="flex w-full gap-3 border-b border-border px-4 py-3 text-left last:border-0 hover:bg-subtle"
                  onClick={() => {
                    setOpen(false);
                    startOpening(async () => {
                      if (!n.readAt) await markNotificationsRead([n.id]);
                      if (n.link) navigate.push(n.link);
                    });
                  }}
                >
                  <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-primary")} aria-hidden />
                  <span className="min-w-0">
                    <span className={cn("block text-sm", n.readAt ? "font-normal text-fg-2" : "font-semibold text-fg")}>
                      {!n.readAt && <span className="sr-only">Unread: </span>}
                      {n.title}
                    </span>
                    {n.body && <span className="mt-0.5 block text-xs text-muted line-clamp-2">{n.body}</span>}
                    <span className="mt-1 block text-[11px] text-muted">{relativeTime(n.createdAt)}</span>
                  </span>
                </button>
              ))
            )}
          </div>
          <div className="border-t border-border px-4 py-2.5">
            <Popover.Close asChild>
              <Link href="/app/notifications" className="text-xs font-medium text-primary hover:underline">
                View all notifications
              </Link>
            </Popover.Close>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

type Result = { type: string; label: string; href: string; meta: string };
type Row = { label: string; href: string; meta: string; icon: React.ComponentType<{ className?: string }> };
type Section = { key: string; heading: string; rows: Row[] };

// Pages that live outside the sidebar but should still be reachable from search.
const PALETTE_ONLY_PAGES = [
  { href: "/app/studio", label: "Write a caption", icon: PenLine, description: "AI writes a post for you to check and schedule", keywords: "new post create ai studio caption" },
  { href: "/app/create/photo", label: "Design a photo", icon: ImageIcon, description: "One image, a carousel or a Story from a template", keywords: "create design image carousel story template" },
  { href: "/app/create/video", label: "Make a video", icon: Clapperboard, description: "A short video with moving words, for Reels", keywords: "create reel video animation template" },
  { href: "/app/notifications", label: "Notifications", icon: Bell, description: "Approvals, posting results and account alerts", keywords: "alerts inbox" },
];
const PALETTE_PAGES = [...ALL_NAV_ITEMS, ...PALETTE_ONLY_PAGES];
// Suggested destinations before anything is typed (looked up by href so labels stay in sync with nav.ts).
const JUMP_TO = ["/app/create", "/app/calendar", "/app/approvals", "/app/analytics", "/app/accounts", "/app/leads"];

function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const listId = React.useId();
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<Result[]>([]);
  // The query whose server search has settled; until it matches the current query, we're still searching.
  const [settled, setSettled] = React.useState<{ q: string; ok: boolean } | null>(null);
  const [index, setIndex] = React.useState(0);
  const listRef = React.useRef<HTMLUListElement>(null);
  const optionRefs = React.useRef<(HTMLLIElement | null)[]>([]);

  React.useEffect(() => {
    if (!open) {
      setQuery("");
      setResults([]);
      setSettled(null);
    }
  }, [open]);

  React.useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      // Forget the settled query too, or retyping it would show "No results" before the new search returns.
      setSettled(null);
      return;
    }
    // A late response for an older query must not overwrite the current one.
    let stale = false;
    const t = setTimeout(async () => {
      try {
        const r = await searchWorkspace(q);
        if (stale) return;
        setResults(r);
        setSettled({ q, ok: true });
      } catch {
        if (stale) return;
        setResults([]);
        setSettled({ q, ok: false });
      }
    }, 200);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [query]);

  const q = query.toLowerCase().trim();
  const searchable = query.trim().length >= 2;
  const finished = searchable && settled?.q === query.trim();
  const searching = searchable && !finished;
  const failed = finished && !settled?.ok;
  const sections: Section[] = [];
  if (!q) {
    sections.push({
      key: "jump",
      heading: "Jump to",
      rows: JUMP_TO.flatMap((href) => {
        const i = ALL_NAV_ITEMS.find((n) => n.href === href);
        return i ? [{ label: i.label, href: i.href, meta: i.description, icon: i.icon }] : [];
      }),
    });
  } else {
    const pages = PALETTE_PAGES.filter((i) => `${i.label} ${i.description} ${i.keywords ?? ""}`.toLowerCase().includes(q))
      .slice(0, 8)
      .map((i) => ({ label: i.label, href: i.href, meta: i.description, icon: i.icon }));
    const byType = (type: string, icon: Row["icon"], meta: (r: Result) => string) =>
      results.filter((r) => r.type === type).map((r) => ({ label: r.label, href: r.href, meta: meta(r), icon }));
    sections.push(
      { key: "pages", heading: "Pages", rows: pages },
      // Only content rows carry a status; campaign and lead meta is empty.
      { key: "posts", heading: "Posts", rows: byType("Content", FileText, (r) => (r.meta ? statusMeta(r.meta).label : "")) },
      { key: "campaigns", heading: "Campaigns", rows: byType("Campaign", Link2, (r) => r.meta) },
      { key: "leads", heading: "Leads", rows: byType("Lead", IndianRupee, (r) => r.meta) },
    );
  }
  const visible = sections.filter((s) => s.rows.length > 0);
  const all = visible.flatMap((s) => s.rows);

  React.useEffect(() => setIndex(0), [query, results.length]);

  // Keep the highlighted option in view while arrowing through a long list (scrolls the list only).
  React.useEffect(() => {
    const list = listRef.current;
    const el = optionRefs.current[index];
    if (!list || !el) return;
    const l = list.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < l.top + 8) list.scrollTop -= l.top + 8 - r.top;
    else if (r.bottom > l.bottom - 8) list.scrollTop += r.bottom - (l.bottom - 8);
  }, [index]);

  const go = (href: string) => {
    onOpenChange(false);
    router.push(href);
  };

  let offset = 0;
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-zinc-950/30 backdrop-blur-[2px] animate-fade-in" />
        <DialogPrimitive.Content className="fixed top-[12vh] left-1/2 z-50 w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-surface shadow-[var(--shadow-pop)] animate-fade-in">
          <DialogPrimitive.Title className="sr-only">Search</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">Search pages, content, campaigns and leads</DialogPrimitive.Description>
          <div className="flex items-center gap-2.5 border-b border-border px-4">
            <Search className="size-4 shrink-0 text-faint" />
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
              className="h-12 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
              aria-label="Search"
              role="combobox"
              aria-expanded="true"
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={all[index] ? `${listId}-opt-${index}` : undefined}
            />
            <span className="hidden sm:inline-flex">
              <Kbd>Esc</Kbd>
            </span>
            <DialogPrimitive.Close className="-mr-1 h-9 shrink-0 rounded-md px-1 text-[13px] font-medium text-muted hover:text-fg sm:hidden">Cancel</DialogPrimitive.Close>
          </div>
          <ul ref={listRef} id={listId} className="max-h-[50vh] overflow-y-auto p-2 scrollbar-thin" role="listbox" aria-label="Results">
            {visible.map((s) => {
              const headingId = `${listId}-${s.key}`;
              const start = offset;
              offset += s.rows.length;
              return (
                <li key={s.key} role="presentation" className="pb-1 last:pb-0">
                  <div id={headingId} aria-hidden className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-[0.06em] text-muted uppercase">
                    {s.heading}
                  </div>
                  <ul role="group" aria-labelledby={headingId}>
                    {s.rows.map((r, j) => {
                      const i = start + j;
                      const Icon = r.icon;
                      return (
                        <li
                          key={`${s.key}-${r.href}-${j}`}
                          ref={(el) => {
                            optionRefs.current[i] = el;
                          }}
                          id={`${listId}-opt-${i}`}
                          role="option"
                          aria-selected={i === index}
                          onMouseMove={() => i !== index && setIndex(i)}
                          // Keep focus in the input so typing and arrow keys keep working.
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => go(r.href)}
                          className={cn("flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2", i === index && "bg-hover")}
                        >
                          <Icon className="size-4 shrink-0 text-muted" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm text-fg">{r.label}</span>
                            {r.meta && <span className="block truncate text-xs text-muted">{r.meta}</span>}
                          </span>
                          {i === index && <CornerDownLeft className="size-3.5 shrink-0 text-faint" aria-hidden />}
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
            })}
            {searching && results.length === 0 && (
              <li role="presentation" className="flex items-center gap-2.5 px-3 py-2.5 text-sm text-muted" aria-live="polite">
                <Loader2 className="size-4 animate-spin text-muted" aria-hidden />
                Searching your workspace…
              </li>
            )}
            {failed && (
              <li role="presentation" className="px-3 py-2.5 text-sm text-muted">
                Search isn't available right now.
              </li>
            )}
            {/* Only once the search has finished (or none runs, under 2 characters), so it never flashes a false "No results". */}
            {all.length === 0 && !failed && (finished || (!searchable && q)) && (
              <li role="presentation" className="px-3 py-8 text-center">
                <p className="text-sm text-fg-2">No results for “{query.trim()}”.</p>
                <p className="mt-1 text-xs text-muted">Try a post title, campaign or lead name.</p>
              </li>
            )}
          </ul>
          <div aria-hidden className="hidden items-center gap-4 border-t border-border px-4 py-2 text-[11px] text-muted sm:flex">
            <span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> Navigate</span>
            <span className="flex items-center gap-1"><Kbd>↵</Kbd> Open</span>
            <span className="flex items-center gap-1"><Kbd>Esc</Kbd> Close</span>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
