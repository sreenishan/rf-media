/**
 * Recurring posts (pure). Works in the workspace's time zone so a post at 9:00 am stays at 9:00 am
 * every week, and a post on the 31st lands on the last day of shorter months.
 */
import { utcToZonedWallTime, zonedWallTimeToUtc } from "@/lib/time";

export type Recurrence = "weekly" | "monthly";
export const RECURRENCES: { value: Recurrence; label: string }[] = [
  { value: "weekly", label: "Every week" },
  { value: "monthly", label: "Every month" },
];
/** Copies are created this far ahead, so the team sees them on the calendar with time to edit. */
export const HORIZON_DAYS = 14;

function addWall(wall: string, rule: Recurrence, n: number): string {
  const [date, time] = wall.split("T") as [string, string];
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  if (rule === "weekly") {
    const t = new Date(Date.UTC(y, m - 1, d + 7 * n));
    return `${t.toISOString().slice(0, 10)}T${time}`;
  }
  const month = m - 1 + n;
  const ty = y + Math.floor(month / 12);
  const tm = ((month % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return `${ty}-${String(tm + 1).padStart(2, "0")}-${String(Math.min(d, lastDay)).padStart(2, "0")}T${time}`;
}

/**
 * Occurrences after `base` that fall in (from, to], stopping at `until` (inclusive, end of that day
 * in the time zone). The base post itself is never returned.
 */
export function occurrences(base: Date, rule: Recurrence, opts: { from: Date; to: Date; until?: Date | null; timeZone: string }): Date[] {
  const baseWall = utcToZonedWallTime(base, opts.timeZone);
  const untilEnd = opts.until ? zonedWallTimeToUtc(`${utcToZonedWallTime(opts.until, opts.timeZone).slice(0, 10)}T23:59`, opts.timeZone) : null;
  const out: Date[] = [];
  for (let n = 1; n < 1000; n++) {
    const at = zonedWallTimeToUtc(addWall(baseWall, rule, n), opts.timeZone);
    if (at > opts.to || (untilEnd && at > untilEnd)) break;
    if (at > opts.from) out.push(at);
  }
  return out;
}

export function describeRecurrence(rule: string | null, until: Date | null, timeZone: string): string | null {
  if (rule !== "weekly" && rule !== "monthly") return null;
  const label = rule === "weekly" ? "Repeats every week" : "Repeats every month";
  return until ? `${label} until ${new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone }).format(until)}` : label;
}
