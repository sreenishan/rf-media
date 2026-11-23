/** Publishing log helpers (pure): how each publish attempt is labelled in the log. */
import { missedActionOf } from "@/lib/late-posts";

export type AttemptRow = { status: string; response: string; error: string | null; retryAt: Date | null; scheduledFor: Date | null; createdAt: Date };

export const LOG_FILTERS = [
  { value: "all", label: "All attempts" },
  { value: "failed", label: "Failed" },
  { value: "succeeded", label: "Published" },
  { value: "reminder_sent", label: "Reminders" },
  { value: "missed", label: "Missed their time" },
] as const;
export type LogFilter = (typeof LOG_FILTERS)[number]["value"];

export function parseLogFilter(v: string | undefined): LogFilter {
  return (LOG_FILTERS.map((f) => f.value) as string[]).includes(v ?? "") ? (v as LogFilter) : "all";
}

export function attemptOutcome(a: AttemptRow): { label: string; tone: "success" | "warning" | "danger" | "info" } {
  if (a.status === "succeeded") {
    let simulated = false;
    try {
      simulated = !!(JSON.parse(a.response) as { simulated?: boolean }).simulated;
    } catch {
      simulated = false;
    }
    return simulated ? { label: "Simulated (demo)", tone: "warning" } : { label: "Published", tone: "success" };
  }
  if (a.status === "reminder_sent") return { label: "Reminder sent", tone: "info" };
  if (a.status === "missed") {
    const action = missedActionOf(a.response);
    const what = action === "moved" ? "moved to a new time" : action === "held" ? "back in Approved" : action === "skipped" ? "skipped" : "not posted";
    return { label: `Missed its time · ${what}`, tone: "warning" };
  }
  return a.retryAt ? { label: "Failed · will retry", tone: "warning" } : { label: "Failed", tone: "danger" };
}

/** Minutes the attempt ran after its scheduled time, when it's more than two minutes late. A missed post didn't run. */
export function minutesLate(a: Pick<AttemptRow, "scheduledFor" | "createdAt"> & { status?: string }): number | null {
  if (!a.scheduledFor || a.status === "missed") return null;
  const late = Math.round((a.createdAt.getTime() - a.scheduledFor.getTime()) / 60_000);
  return late > 2 ? late : null;
}
