"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Select } from "@/components/ui/input";

export function AccountFilter({ accounts, value }: { accounts: { id: string; label: string }[]; value: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (
    <Select
      aria-label="Account"
      value={value}
      className="h-8 w-auto min-w-40 text-[13px]"
      onChange={(e) => {
        const p = new URLSearchParams(params.toString());
        if (e.target.value) p.set("account", e.target.value);
        else p.delete("account");
        router.push(`${pathname}?${p.toString()}`);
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
