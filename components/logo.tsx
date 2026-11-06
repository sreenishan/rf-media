import Link from "next/link";
import { cn } from "@/lib/utils";
import { BRAND } from "@/lib/brand";

/**
 * RF Media's logo: white "RF" under a grey bar, on red. Drawn inline so it stays sharp at every
 * size. Same artwork as app/icon.svg, which the favicon and app icons are made from.
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex size-7 shrink-0", className)} aria-hidden>
      <svg viewBox="0 0 192 192" className="size-full">
        <rect width="192" height="192" fill="#FE4A49" />
        <rect x="9.6" y="30.5" width="170.5" height="16.6" fill="#6D6D6D" />
        <path
          fill="#FFF"
          fillRule="evenodd"
          d="M9.7 162.8V62.3H61.9A28.8 30 0 0 1 90.7 92.3A28.8 28.7 0 0 1 73.1 118.7L91.6 162.8H65.8L50.3 123.2H33.3V162.8ZM33.3 80.2H53.8A12.6 12.8 0 0 1 53.8 105.8H33.3Z"
        />
        <path fill="#FFF" d="M108.9 62.3H180.1V82H133.1V104.6H170.4V123.3H133.1V162.8H108.9Z" />
      </svg>
    </span>
  );
}

export function Logo({ href = "/", className }: { href?: string; className?: string }) {
  return (
    <Link href={href} className={cn("inline-flex items-center gap-2 font-semibold tracking-tight text-fg", className)}>
      <LogoMark />
      <span className="text-[15px]">{BRAND.name}</span>
    </Link>
  );
}
