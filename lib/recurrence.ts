/**
 * Recurring posts (pure). A series runs in its post's zone (postZone in lib/time.ts: the account's own
 * zone, otherwise the workspace's), the zone the post's time was picked in. So a post at 9:00 am on a
 * Monday stays at 9:00 am on a Monday for its audience every week, across daylight saving, and a post
 * on the 31st lands on the last day of shorter months. Each copy belongs to a local date in that zone,
 * and copies are matched by that date, not by their moment, so moving the original post or changing a
 * zone never makes a second copy for a date.
 */
import { dayKey, formatInZone, utcToZonedWallTime, zonedWallTimeToUtc, zoneCity } from "@/lib/time";

export type Recurrence = "weekly" | "monthly";
export const RECURRENCES: { value: Recurrence; label: string }[] = [
  { value: "weekly", label: "Every week" },
  { value: "monthly", label: "Every month" },
];
/** Copies are created this far ahead, so the team sees them on the calendar with time to edit. */
export const HORIZON_DAYS = 14;

/** One copy of a series: its moment, and its local date in the post's zone ("YYYY-MM-DD"), which identifies it. */
export type Occurrence = { at: Date; day: string };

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
 * Occurrences after `base` that fall in (from, to], worked out in `timeZone` (the post's zone), up to
 * the end of the `until` date ("YYYY-MM-DD") in that zone, inclusive. The base post itself is never
 * returned.
 */
export function occurrences(base: Date, rule: Recurrence, opts: { from: Date; to: Date; until?: string | null; timeZone: string }): Occurrence[] {
  const baseWall = utcToZonedWallTime(base, opts.timeZone);
  const out: Occurrence[] = [];
  for (let n = 1; n < 1000; n++) {
    const wall = addWall(baseWall, rule, n);
    // The rule's own date, even when its time falls in a skipped hour and the moment moves past it.
    const day = wall.slice(0, 10);
    const at = zonedWallTimeToUtc(wall, opts.timeZone);
    if (at > opts.to || (opts.until && day > opts.until)) break;
    if (at > opts.from) out.push({ at, day });
  }
  return out;
}

/**
 * How a date that isn't a moment is stored (an end date, the date a copy is for): 12:00 UTC on that
 * date, so its UTC date is the date itself, whichever zone later reads it.
 */
export function dateAtNoonUtc(day: string): Date {
  return new Date(`${day}T12:00:00.000Z`);
}

/** Whether `value` is a real calendar date written as "YYYY-MM-DD" (Date would roll 30 Feb over to March). */
export function isDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const noon = dateAtNoonUtc(value);
  return !Number.isNaN(noon.getTime()) && noon.toISOString().startsWith(value);
}

/**
 * A stored end date as it was picked ("YYYY-MM-DD"). End dates are stored at 12:00 UTC; older ones
 * were noon in the server's own zone (UTC or India), which falls on the same UTC date.
 */
export function untilDay(until: Date): string {
  return until.toISOString().slice(0, 10);
}

/**
 * The local date a copy was made for. Copies store it at 12:00 UTC (dateAtNoonUtc). Older copies, made
 * before copies were keyed by date, stored their own moment, which is read as its date in the post's
 * zone. (An older moment at exactly 12:00 UTC reads as that UTC date, which is its local date in every
 * zone less than 12 hours ahead of UTC.)
 */
export function occurrenceDay(stored: Date, timeZone: string): string {
  const iso = stored.toISOString();
  return iso.endsWith("T12:00:00.000Z") ? iso.slice(0, 10) : dayKey(stored, timeZone);
}

function ordinal(n: number) {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th";
  return `${n}${suffix}`;
}

/**
 * The repeat in words, in the post's zone and naming it ("Repeats every Monday at 9:00 am London time
 * until 31 Dec 2026"). `base` is the post's time; the end date ("YYYY-MM-DD") is shown as picked,
 * never shifted into a zone.
 */
export function describeRecurrence(rule: string | null, opts: { base: Date | null; until: string | null; timeZone: string }): string | null {
  if (rule !== "weekly" && rule !== "monthly") return null;
  let label = rule === "weekly" ? "Repeats every week" : "Repeats every month";
  if (opts.base) {
    const time = `${formatInZone(opts.base, opts.timeZone, { hour: "numeric", minute: "2-digit" })} ${opts.timeZone === "UTC" ? "UTC" : `${zoneCity(opts.timeZone)} time`}`;
    const dayOfMonth = Number(utcToZonedWallTime(opts.base, opts.timeZone).slice(8, 10));
    label =
      rule === "weekly"
        ? `Repeats every ${formatInZone(opts.base, opts.timeZone, { weekday: "long" })} at ${time}`
        : `Repeats on the ${ordinal(dayOfMonth)} of every month${dayOfMonth > 28 ? " (the last day in shorter months)" : ""} at ${time}`;
  }
  return opts.until ? `${label} until ${formatInZone(dateAtNoonUtc(opts.until), "UTC", { day: "numeric", month: "short", year: "numeric" })}` : label;
}
