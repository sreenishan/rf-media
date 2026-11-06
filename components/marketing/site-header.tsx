"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ArrowRight } from "lucide-react";
import { Logo } from "@/components/logo";
import { ButtonLink } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme";
import { cn } from "@/lib/utils";

export const MARKETING_NAV = [
  { href: "/features", label: "Features" },
  { href: "/use-cases", label: "Use cases" },
  { href: "/pricing", label: "Pricing" },
  { href: "/demo", label: "Sample report" },
  { href: "/faq", label: "FAQ" },
];

/** Hamburger that morphs into a close icon. */
function MenuIcon({ open }: { open: boolean }) {
  const bar = "absolute left-1/2 h-[1.5px] w-[18px] -translate-x-1/2 rounded-full bg-current transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]";
  return (
    <span className="relative block size-5" aria-hidden>
      <span className={cn(bar, open ? "top-1/2 -translate-y-1/2 rotate-45" : "top-[6px]")} />
      <span className={cn(bar, "top-1/2 -translate-y-1/2", open && "scale-x-0 opacity-0")} />
      <span className={cn(bar, open ? "top-1/2 -translate-y-1/2 -rotate-45" : "bottom-[6px]")} />
    </span>
  );
}

export function SiteHeader() {
  const pathname = usePathname();
  const [open, setOpen] = React.useState(false);
  const [scrolled, setScrolled] = React.useState(false);
  const [pill, setPill] = React.useState<{ x: number; w: number; visible: boolean }>({ x: 0, w: 0, visible: false });
  const navRef = React.useRef<HTMLElement>(null);
  const isActive = (href: string) => pathname === href || pathname.startsWith(href + "/");

  React.useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Hover highlight that glides between links.
  const moveTo = (el: HTMLElement) => {
    const nav = navRef.current;
    if (!nav) return;
    const n = nav.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    setPill({ x: r.left - n.left, w: r.width, visible: true });
  };

  return (
    // z-45: above the menu's dimming overlay (z-40), so the close button stays crisp; below the menu panel (z-50).
    <header className="mk-header sticky top-0 z-[45]" data-scrolled={scrolled || open}>
      <div className="mk-container flex h-16 items-center gap-6 lg:h-[72px]">
        <Logo className="group shrink-0 [&>span:first-child]:transition-transform [&>span:first-child]:duration-500 hover:[&>span:first-child]:rotate-[-8deg] hover:[&>span:first-child]:scale-110" />
        {/* The full nav needs ~780px, so it only appears from lg; tablets and phones use the menu sheet. */}
        <nav ref={navRef} className="relative hidden items-center lg:flex" aria-label="Main" onMouseLeave={() => setPill((p) => ({ ...p, visible: false }))}>
          <span
            aria-hidden
            className="mk-nav-pill pointer-events-none absolute top-1/2 left-0 h-8 rounded-full bg-[var(--mk-line)]"
            style={{ transform: `translate3d(${pill.x}px, -50%, 0)`, width: pill.w, opacity: pill.visible ? 1 : 0 }}
          />
          {MARKETING_NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onMouseEnter={(e) => moveTo(e.currentTarget)}
              onFocus={(e) => moveTo(e.currentTarget)}
              aria-current={isActive(item.href) ? "page" : undefined}
              className={cn(
                "relative rounded-full px-3.5 py-1.5 text-sm font-medium whitespace-nowrap transition-colors duration-200",
                isActive(item.href) ? "text-fg" : "text-muted hover:text-fg",
              )}
            >
              {item.label}
              {isActive(item.href) && <span aria-hidden className="absolute inset-x-3.5 -bottom-[3px] h-px bg-[linear-gradient(90deg,transparent,var(--mk-accent),transparent)]" />}
            </Link>
          ))}
        </nav>
        <div className="ml-auto hidden items-center gap-2 lg:flex">
          <ThemeToggle />
          <Link href="/sign-in" className="rounded-full px-3.5 py-1.5 text-sm font-medium whitespace-nowrap text-fg-2 transition-colors hover:text-fg">
            Sign in
          </Link>
          <ButtonLink href="/sign-up" className="mk-shine mk-shine-idle rounded-full pr-3 pl-4">
            Start free trial <ArrowRight className="mk-arrow" />
          </ButtonLink>
        </div>

        <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
          <div className="ml-auto flex items-center gap-1 lg:hidden">
            <ThemeToggle />
            <ButtonLink href="/sign-up" size="sm" className="mk-shine hidden rounded-full min-[400px]:inline-flex">
              Start free trial
            </ButtonLink>
            <DialogPrimitive.Trigger
              className="inline-flex size-10 items-center justify-center rounded-full text-fg-2 transition-colors hover:bg-hover hover:text-fg"
              aria-label={open ? "Close menu" : "Open menu"}
            >
              <MenuIcon open={open} />
            </DialogPrimitive.Trigger>
          </div>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="mk-overlay fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px] lg:hidden" />
            <DialogPrimitive.Content
              className="mk mk-menu fixed inset-x-3 top-[4.25rem] z-50 rounded-2xl border border-[var(--mk-glass-border)] bg-[var(--mk-panel)] p-3 shadow-[var(--mk-shadow-xl)] backdrop-blur-xl lg:hidden"
              onOpenAutoFocus={(e) => e.preventDefault()}
            >
              <DialogPrimitive.Title className="sr-only">Menu</DialogPrimitive.Title>
              <DialogPrimitive.Description className="sr-only">Site navigation</DialogPrimitive.Description>
              <nav className="grid gap-0.5" aria-label="Mobile">
                {MARKETING_NAV.map((item, i) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setOpen(false)}
                    aria-current={isActive(item.href) ? "page" : undefined}
                    style={{ "--d": `${60 + i * 45}ms` } as React.CSSProperties}
                    className={cn(
                      "mk-menu-item flex items-center justify-between rounded-xl px-3.5 py-3 text-[15px] font-medium transition-colors hover:bg-[var(--mk-line)] hover:text-fg",
                      isActive(item.href) ? "bg-[var(--mk-line)] text-fg" : "text-fg-2",
                    )}
                  >
                    {item.label}
                    <ArrowRight className="size-4 text-muted" aria-hidden />
                  </Link>
                ))}
              </nav>
              <div className="mk-menu-item mt-2 grid gap-2 border-t border-[var(--mk-line)] pt-3" style={{ "--d": "300ms" } as React.CSSProperties}>
                <ButtonLink href="/sign-up" size="lg" className="mk-shine rounded-xl" onClick={() => setOpen(false)}>
                  Start free trial <ArrowRight className="mk-arrow" />
                </ButtonLink>
                <ButtonLink href="/sign-in" variant="secondary" size="lg" className="rounded-xl" onClick={() => setOpen(false)}>
                  Sign in
                </ButtonLink>
              </div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      </div>
    </header>
  );
}
