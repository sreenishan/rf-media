"use client";

import Link from "next/link";
import { MailWarning } from "lucide-react";
import { useAction } from "@/components/use-action";
import { resendVerification } from "@/app/(auth)/actions";

export function VerifyEmailBanner({ email, showOutbox }: { email: string; showOutbox: boolean }) {
  const { run, pending } = useAction(resendVerification);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-warning/20 print:hidden bg-warning-soft px-4 py-2 text-[13px] text-warning sm:px-6">
      <MailWarning className="size-4 shrink-0" />
      <span>
        Verify <strong className="font-medium">{email}</strong> to invite teammates, upgrade, and publish.
      </span>
      <button className="font-medium underline underline-offset-2 disabled:opacity-60" disabled={pending} onClick={() => run(undefined)}>
        {pending ? "Sending…" : "Resend email"}
      </button>
      {showOutbox && (
        <Link href="/dev/outbox" className="font-medium underline underline-offset-2">
          Open dev outbox
        </Link>
      )}
    </div>
  );
}
