import { Skeleton } from "@/components/ui/misc";

/**
 * Shown instantly on every in-app navigation while the next page renders on the server.
 * The sidebar and top bar stay put; only the content area is replaced.
 */
export default function AppLoading() {
  return (
    <div aria-busy="true" aria-label="Loading" className="animate-fade-in">
      <div className="mb-6 space-y-2.5">
        <Skeleton className="h-6 w-56" />
        <Skeleton className="h-4 w-full max-w-md" />
      </div>
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="rounded-xl border border-border bg-surface p-4 shadow-[var(--shadow-card)]">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="mt-3 h-7 w-20" />
            <Skeleton className="mt-2 h-3 w-28" />
          </div>
        ))}
      </div>
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="rounded-xl border border-border bg-surface p-5 shadow-[var(--shadow-card)] xl:col-span-2">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="mt-5 h-52 w-full" />
        </div>
        <div className="space-y-3 rounded-xl border border-border bg-surface p-5 shadow-[var(--shadow-card)]">
          <Skeleton className="h-4 w-32" />
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      </div>
      <span className="sr-only">Loading…</span>
    </div>
  );
}
