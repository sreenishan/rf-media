import * as React from "react";
import { LegalNotice } from "@/components/marketing/section";

export function LegalPage({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20">
      <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-sm text-muted">Last updated {updated}</p>
      <div className="mt-8">
        <LegalNotice />
      </div>
      <article className="prose-legal">{children}</article>
    </div>
  );
}
