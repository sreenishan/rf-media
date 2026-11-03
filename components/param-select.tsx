"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useNavigate } from "@/components/nav-progress";
import { Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * A select that writes its value to a URL search param (empty = remove).
 * `label` is the empty option's text ("All accounts"); `ariaLabel` names the control ("Account") and defaults to `label`.
 */
export function ParamSelect({
  name,
  value,
  label,
  options,
  ariaLabel,
  className,
}: {
  name: string;
  value: string;
  label: string;
  options: { value: string; label: string }[];
  ariaLabel?: string;
  className?: string;
}) {
  const { push, pending } = useNavigate();
  const pathname = usePathname();
  const params = useSearchParams();
  return (
    <Select
      aria-label={ariaLabel ?? label}
      value={value}
      aria-busy={pending}
      className={cn("h-9 w-auto min-w-36 text-[13px]", value && "border-primary text-primary", pending && "opacity-70", className)}
      onChange={(e) => {
        const p = new URLSearchParams(params.toString());
        if (e.target.value) p.set(name, e.target.value);
        else p.delete(name);
        push(`${pathname}?${p.toString()}`);
      }}
    >
      <option value="">{label}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </Select>
  );
}
