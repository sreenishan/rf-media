import * as React from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

const variants = {
  primary: "bg-primary btn-primary text-primary-fg hover:bg-primary-hover",
  secondary: "bg-surface text-fg border border-border hover:bg-subtle shadow-[var(--shadow-card)]",
  ghost: "text-fg-2 hover:bg-hover hover:text-fg",
  danger: "bg-danger text-white hover:bg-red-700 shadow-sm",
  "danger-ghost": "text-danger hover:bg-danger-soft",
  // -my-1 py-1: a ~28px tap target without shifting the surrounding layout.
  link: "text-primary font-medium hover:underline underline-offset-4 px-0 h-auto -my-1 py-1 rounded-sm",
} as const;

// Below sm (phones) controls are taller so they are comfortable touch targets (44px for md/icon).
const sizes = {
  sm: "h-9 sm:h-8 px-3 text-[13px] gap-1.5 rounded-md",
  md: "h-11 sm:h-9 px-4 sm:px-3.5 text-[15px] sm:text-sm gap-2 rounded-lg",
  lg: "h-12 sm:h-11 px-5 text-[15px] gap-2 rounded-lg",
  icon: "h-11 w-11 sm:h-9 sm:w-9 rounded-lg",
  "icon-sm": "h-9 w-9 sm:h-8 sm:w-8 rounded-md",
} as const;

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof variants;
  size?: keyof typeof sizes;
  loading?: boolean;
};

export function buttonClass(variant: keyof typeof variants = "primary", size: keyof typeof sizes = "md", className?: string) {
  return cn(
    "inline-flex items-center justify-center font-medium whitespace-nowrap transition-[color,background-color,border-color,transform] select-none active:scale-[0.98] motion-reduce:active:scale-100",
    "disabled:opacity-50 disabled:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
    // Size first so a variant can override it (the link variant drops height and padding).
    sizes[size],
    variants[variant],
    className,
  );
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading, className, children, disabled, type = "button", ...props },
  ref,
) {
  return (
    <button ref={ref} type={type} className={buttonClass(variant, size, className)} disabled={disabled || loading} {...props}>
      {loading && <Loader2 className="animate-spin" aria-hidden />}
      {children}
    </button>
  );
});

export function ButtonLink({
  href,
  variant = "primary",
  size = "md",
  className,
  children,
  ...props
}: React.ComponentProps<typeof Link> & { variant?: keyof typeof variants; size?: keyof typeof sizes }) {
  return (
    <Link href={href} className={buttonClass(variant, size, className)} {...props}>
      {children}
    </Link>
  );
}
