"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Menu, X } from "lucide-react";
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

export function SiteHeader() {
  const pathname = usePathname();
  const [open, setOpen] = React.useState(false);
  const isActive = (href: string) => pathname === href || pathname.startsWith(href + "/");
  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-bg/80 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4 sm:px-6">
        <Logo className="shrink-0" />
        {/* The full nav needs ~780px, so it only appears from lg; tablets use the menu sheet. */}
        <nav className="hidden items-center gap-1 lg:flex" aria-label="Main">
          {MARKETING_NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive(item.href) ? "page" : undefined}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors",
                isActive(item.href) ? "text-fg" : "text-muted hover:text-fg",
              )}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto hidden items-center gap-2 lg:flex">
          <ThemeToggle />
          <Link href="/sign-in" className="rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap text-fg-2 hover:text-fg">
            Sign in
          </Link>
          <ButtonLink href="/sign-up">Start free trial</ButtonLink>
        </div>

        <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
          <div className="ml-auto flex items-center gap-2 lg:hidden">
            <ThemeToggle />
            <ButtonLink href="/sign-up">Start free trial</ButtonLink>
            <DialogPrimitive.Trigger
              className="inline-flex size-9 items-center justify-center rounded-lg text-fg-2 hover:bg-hover"
              aria-label="Open menu"
            >
              <Menu className="size-5" />
            </DialogPrimitive.Trigger>
          </div>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-zinc-950/30 animate-fade-in lg:hidden" />
            <DialogPrimitive.Content className="fixed inset-x-0 top-0 z-50 border-b border-border bg-surface p-4 shadow-[var(--shadow-pop)] animate-fade-in lg:hidden">
              <DialogPrimitive.Title className="sr-only">Menu</DialogPrimitive.Title>
              <DialogPrimitive.Description className="sr-only">Site navigation</DialogPrimitive.Description>
              <div className="flex items-center justify-between">
                <Logo />
                <DialogPrimitive.Close className="inline-flex size-9 items-center justify-center rounded-lg text-muted hover:bg-hover" aria-label="Close menu">
                  <X className="size-5" />
                </DialogPrimitive.Close>
              </div>
              <nav className="mt-4 grid gap-1" aria-label="Mobile">
                {MARKETING_NAV.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setOpen(false)}
                    aria-current={isActive(item.href) ? "page" : undefined}
                    className={cn(
                      "rounded-lg px-3 py-2.5 text-[15px] font-medium hover:bg-subtle hover:text-fg",
                      isActive(item.href) ? "bg-subtle text-fg" : "text-fg-2",
                    )}
                  >
                    {item.label}
                  </Link>
                ))}
              </nav>
              <div className="mt-4 grid gap-2 border-t border-border pt-4">
                <ButtonLink href="/sign-up" size="lg" onClick={() => setOpen(false)}>
                  Start free trial
                </ButtonLink>
                <ButtonLink href="/sign-in" variant="secondary" size="lg" onClick={() => setOpen(false)}>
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
