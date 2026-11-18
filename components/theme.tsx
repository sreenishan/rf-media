"use client";

import * as React from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";

export type ThemeChoice = "system" | "light" | "dark";
export const THEME_KEY = "rf-theme";

/**
 * Runs in <head> before first paint so a saved Light/Dark choice never flashes the other theme.
 * "System" leaves data-theme unset and the CSS follows prefers-color-scheme.
 */
export const THEME_SCRIPT = `try{var t=localStorage.getItem("${THEME_KEY}");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

export function applyTheme(choice: ThemeChoice) {
  const root = document.documentElement;
  if (choice === "system") delete root.dataset.theme;
  else root.dataset.theme = choice;
  try {
    if (choice === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Storage blocked (private mode): the choice still applies for this page view.
  }
}

function readChoice(): ThemeChoice {
  try {
    const t = localStorage.getItem(THEME_KEY);
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

const OPTIONS: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { value: "system", label: "System", icon: Monitor },
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
];

/** Segmented System / Light / Dark control. `compact` hides the labels (icons only). */
export function ThemeSwitcher({ compact, className }: { compact?: boolean; className?: string }) {
  const [choice, setChoice] = React.useState<ThemeChoice>("system");
  React.useEffect(() => setChoice(readChoice()), []);
  return (
    <div role="radiogroup" aria-label="Theme" className={cn("inline-flex rounded-2xl border border-border bg-subtle p-0.5", className)}>
      {OPTIONS.map((o) => {
        const on = choice === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={compact ? o.label : undefined}
            title={compact ? o.label : undefined}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setChoice(o.value);
              applyTheme(o.value);
            }}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
              on ? "bg-surface text-fg shadow-[var(--shadow-card)]" : "text-muted hover:text-fg",
            )}
          >
            <o.icon className="size-3.5" aria-hidden />
            {!compact && o.label}
          </button>
        );
      })}
    </div>
  );
}

function effectiveTheme(): "light" | "dark" {
  const set = document.documentElement.dataset.theme;
  if (set === "light" || set === "dark") return set;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/**
 * One-click switch between light and dark, always visible. It saves an explicit choice; "System"
 * (follow the device) stays available in the account menu and Settings.
 */
export function ThemeToggle({ className }: { className?: string }) {
  const [theme, setTheme] = React.useState<"light" | "dark" | null>(null);
  React.useEffect(() => {
    setTheme(effectiveTheme());
    // Follow the device while the choice is "System", and other tabs or the menu switcher.
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => setTheme(effectiveTheme());
    media.addEventListener("change", sync);
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      media.removeEventListener("change", sync);
      observer.disconnect();
    };
  }, []);
  const next = theme === "dark" ? "light" : "dark";
  const label = theme ? `Switch to ${next} theme` : "Switch theme";
  return (
    <button
      type="button"
      onClick={() => {
        applyTheme(next);
        setTheme(next);
      }}
      aria-label={label}
      title={label}
      className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-fg-2 transition-colors hover:bg-hover hover:text-fg", className)}
    >
      {/* Before mount the theme isn't known on the server: show a neutral icon to avoid a mismatch. */}
      {theme === "dark" ? <Sun className="size-[18px]" aria-hidden /> : theme === "light" ? <Moon className="size-[18px]" aria-hidden /> : <Monitor className="size-[18px] opacity-0" aria-hidden />}
    </button>
  );
}
