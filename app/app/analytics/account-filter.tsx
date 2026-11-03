"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useNavigate } from "@/components/nav-progress";
import { Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export function AccountFilter({ accounts, value }: { accounts: { id: string; label: string }[]; value: string }) {
  const { push, pending } = useNavigate();
  const pathname = usePathname();
  const params = useSearchParams();
  return (
    <Select
      aria-label="Account"
      value={value}
      aria-busy={pending}
      className={cn("h-9 w-auto min-w-40 text-[13px]", value && "border-primary text-primary", pending && "opacity-70")}
      onChange={(e) => {
        const p = new URLSearchParams(params.toString());
        if (e.target.value) p.set("account", e.target.value);
        else p.delete("account");
        push(`${pathname}?${p.toString()}`);
      }}
    >
      <option value="">All accounts</option>
      {accounts.map((a) => (
        <option key={a.id} value={a.id}>
          {a.label}
        </option>
      ))}
    </Select>
  );
}
