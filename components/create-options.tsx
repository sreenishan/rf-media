import Link from "next/link";
import { ArrowRight, Clapperboard, ImageIcon, PenLine, Play, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type Option = { href: string; title: string; text: string; short: string; icon: LucideIcon; art: "caption" | "photo" | "video" };

/** The three ways to start a post, in plain words. */
export const CREATE_OPTIONS: Option[] = [
  {
    href: "/app/studio",
    title: "Write a caption",
    text: "AI writes the post for you: caption, hashtags and what people should do next. You check it, then add a photo or video.",
    short: "AI writes the words for your post",
    icon: PenLine,
    art: "caption",
  },
  {
    href: "/app/create/photo",
    title: "Design a photo",
    text: "Pick a style, add your words, done. Make one image, a carousel people swipe through, or a Story.",
    short: "One image, a carousel or a Story",
    icon: ImageIcon,
    art: "photo",
  },
  {
    href: "/app/create/video",
    title: "Make a video",
    text: "A short video with moving words, ready for Reels. No filming or editing needed.",
    short: "A short Reel with moving words",
    icon: Clapperboard,
    art: "video",
  },
];

function Art({ kind }: { kind: Option["art"] }) {
  if (kind === "caption")
    return (
      <div className="flex h-full items-center justify-center">
        <div className="w-[78%] rounded-lg border border-border bg-surface p-3 shadow-[var(--shadow-card)] transition-transform duration-300 group-hover:-translate-y-0.5">
          <div className="flex items-center gap-2">
            <span className="size-5 rounded-full bg-gradient-to-br from-primary to-fuchsia-500" />
            <span className="h-2 w-16 rounded-full bg-fg/15" />
          </div>
          <div className="mt-3 space-y-1.5">
            <span className="block h-2 w-full rounded-full bg-fg/12" />
            <span className="block h-2 w-[86%] rounded-full bg-fg/12" />
            <span className="block h-2 w-[64%] rounded-full bg-fg/12" />
          </div>
          <div className="mt-3 flex gap-1">
            {["#grow", "#local", "#new"].map((t) => (
              <span key={t} className="rounded-full bg-primary-soft px-1.5 py-0.5 text-[9px] font-semibold text-primary">
                {t}
              </span>
            ))}
          </div>
        </div>
      </div>
    );
  if (kind === "photo")
    return (
      <div className="relative flex h-full items-center justify-center">
        <span className="absolute h-[72%] w-[38%] -translate-x-[46%] -rotate-[9deg] rounded-md bg-[#0f2a4a] shadow-md transition-transform duration-300 group-hover:-translate-x-[54%]" />
        <span className="absolute h-[72%] w-[38%] translate-x-[46%] rotate-[9deg] rounded-md bg-[#d8f3e6] shadow-md transition-transform duration-300 group-hover:translate-x-[54%]" />
        <span className="relative flex h-[76%] w-[40%] flex-col justify-end rounded-md bg-[#fbf6ea] p-2 shadow-lg ring-1 ring-black/5">
          <span className="block text-[15px] leading-[1.05] font-extrabold text-zinc-900">
            Fresh <span className="text-[#e8323b]">every</span> day
          </span>
          <span className="mt-1.5 block h-1.5 w-2/3 rounded-full bg-zinc-900/15" />
        </span>
      </div>
    );
  return (
    <div className="flex h-full items-center justify-center">
      <div className="relative flex aspect-[9/16] h-[82%] flex-col justify-between overflow-hidden rounded-lg bg-gradient-to-b from-zinc-900 to-indigo-950 p-2 shadow-lg ring-1 ring-black/10">
        <span className="block text-[11px] leading-tight font-extrabold text-white">
          Big <span className="text-fuchsia-400">news</span>
        </span>
        <span className="absolute inset-0 m-auto flex size-8 items-center justify-center rounded-full bg-white/90 text-zinc-900 shadow transition-transform duration-300 group-hover:scale-110">
          <Play className="ml-0.5 size-3.5" aria-hidden />
        </span>
        <span className="block h-1 overflow-hidden rounded-full bg-white/25">
          <span className="block h-full w-2/5 rounded-full bg-white" />
        </span>
      </div>
    </div>
  );
}

/** Large cards for the Create page. */
export function CreateCards({ className }: { className?: string }) {
  return (
    <ul className={cn("grid gap-4 md:grid-cols-3", className)}>
      {CREATE_OPTIONS.map((o) => (
        <li key={o.href}>
          <Link
            href={o.href}
            className="group flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-[var(--shadow-card)] transition-[border-color,box-shadow] hover:border-primary/40 hover:shadow-[var(--shadow-pop)] focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none"
          >
            <div className="h-32 border-b border-border bg-gradient-to-br from-primary-soft/70 via-subtle to-surface md:h-40" aria-hidden>
              <Art kind={o.art} />
            </div>
            <div className="flex flex-1 flex-col p-5">
              <p className="flex items-center gap-2 text-base font-semibold text-fg">
                <o.icon className="size-[18px] text-primary" aria-hidden /> {o.title}
              </p>
              <p className="mt-1.5 flex-1 text-[13px] leading-relaxed text-muted">{o.text}</p>
              <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-primary">
                Start <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
              </span>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** A compact row of the same three choices, for the dashboard. */
export function CreateShortcuts({ className }: { className?: string }) {
  return (
    <ul className={cn("grid gap-2 sm:grid-cols-3", className)}>
      {CREATE_OPTIONS.map((o) => (
        <li key={o.href}>
          <Link
            href={o.href}
            className="group flex h-full items-center gap-3 rounded-xl border border-border bg-surface px-3.5 py-3 shadow-[var(--shadow-card)] transition-colors hover:border-primary/40 hover:bg-subtle focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none"
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
              <o.icon className="size-[18px]" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-fg">{o.title}</span>
              <span className="block truncate text-xs text-muted">{o.short}</span>
            </span>
            <ArrowRight className="size-4 shrink-0 text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-primary" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}
