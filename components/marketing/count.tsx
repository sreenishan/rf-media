import { cn } from "@/lib/utils";

/**
 * A number that counts up from 0 when it scrolls into view (MotionScope animates it). The server
 * renders the final text, so it's correct without JavaScript and for reduced motion; the width is
 * reserved from the final text so counting never shifts the layout.
 */
export function Count({
  value,
  text,
  decimals = 0,
  prefix = "",
  suffix = "",
  duration,
  className,
}: {
  value: number;
  /** The exact final text, e.g. "48.2K" or "1,204". */
  text: string;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  duration?: number;
  className?: string;
}) {
  return (
    <span
      data-count={value}
      data-decimals={decimals}
      data-prefix={prefix}
      data-suffix={suffix}
      data-duration={duration}
      className={cn("inline-block tabular", className)}
      style={{ minWidth: `${text.length * 0.62}em` }}
    >
      {text}
    </span>
  );
}
