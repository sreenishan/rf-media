import * as React from "react";
import { cn } from "@/lib/utils";
import { InfoTip } from "@/components/ui/tooltip";

const fieldBase =
  // 16px text below sm: iOS zooms the page when a focused field's text is smaller.
  "w-full rounded-2xl border border-transparent bg-subtle px-3.5 text-base text-fg sm:text-sm placeholder:text-faint clay-inset transition-colors focus:border-primary/50 focus:bg-surface focus:outline-none focus:ring-4 focus:ring-primary/15 disabled:text-muted disabled:opacity-70 aria-invalid:border-danger aria-invalid:ring-danger/10 aria-invalid:focus:border-danger aria-invalid:focus:ring-danger/15";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...props }, ref) {
    return <input ref={ref} className={cn(fieldBase, "h-11 sm:h-10", className)} {...props} />;
  },
);

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...props }, ref) {
    return <textarea ref={ref} className={cn(fieldBase, "min-h-24 py-2 leading-relaxed", className)} {...props} />;
  },
);

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, children, ...props }, ref) {
    return (
      <select
        ref={ref}
        // select-chevron is a background image; forced-colors modes drop those, so fall back to the native arrow there.
        className={cn(fieldBase, "h-11 sm:h-10 cursor-pointer appearance-none select-chevron pr-9 disabled:cursor-not-allowed forced-colors:appearance-auto", className)}
        {...props}
      >
        {children}
      </select>
    );
  },
);

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("text-[13px] font-bold text-fg", className)} {...props} />;
}

type ControlProps = { id?: string; "aria-describedby"?: string; "aria-invalid"?: React.AriaAttributes["aria-invalid"] };

/**
 * Label + control + hint/error, with accessible wiring via `id`.
 * When the single child is the control `htmlFor` points at (same `id`), it gets
 * aria-describedby (hint/error) and aria-invalid (when there is an error) unless it sets its own.
 */
export function Field({
  label,
  htmlFor,
  hint,
  error,
  tip,
  optional,
  className,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: React.ReactNode;
  error?: string | string[];
  tip?: string;
  optional?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const message = Array.isArray(error) ? error[0] : error;
  const msgId = htmlFor && (message || hint) ? `${htmlFor}-msg` : undefined;
  let control = children;
  if (htmlFor && React.isValidElement<ControlProps>(children) && children.type !== React.Fragment && children.props.id === htmlFor) {
    const own = children.props;
    const describedBy = [own["aria-describedby"], msgId].filter(Boolean).join(" ") || undefined;
    control = React.cloneElement(children, {
      "aria-describedby": describedBy,
      "aria-invalid": own["aria-invalid"] ?? (message ? true : undefined),
    });
  }
  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex items-center gap-1.5">
        <Label htmlFor={htmlFor}>{label}</Label>
        {optional && <span className="text-xs text-muted">Optional</span>}
        {tip && <InfoTip>{tip}</InfoTip>}
      </div>
      {control}
      {message ? (
        <p id={msgId} className="text-xs text-danger" role="alert">
          {message}
        </p>
      ) : hint ? (
        <p id={msgId} className="text-xs text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
