/**
 * The Studio's "Schedule for" field. It keeps the moment the person picked, with the text as they typed
 * it and the zone they typed it in. A post's zone follows its account, so switching the account changes
 * the zone the field shows, never the moment: the field then shows that same moment in the new zone, with
 * a short notice. (Reading the typed text again in the new zone would move the post by the difference
 * between the zones.) Keeping the moment itself also keeps a time in the hour repeated when the clocks go
 * back, which its text alone can't tell apart.
 */
import { formatInZone, utcToZonedWallTime, wallTimeExists, zoneCity, zonedWallTimeToUtc } from "@/lib/time";

export type PickedTime = {
  /** The moment the post goes out, or null while the field is empty or not a full date and time. */
  at: Date | null;
  /** The field's text ("YYYY-MM-DDTHH:mm") in `zone`, as typed or as first shown. */
  wall: string;
  zone: string;
};

/** A saved or suggested moment, shown in `zone`. */
export function pickMoment(at: Date | string | null, zone: string): PickedTime {
  const d = at ? new Date(at) : null;
  return { at: d, wall: d ? utcToZonedWallTime(d, zone) : "", zone };
}

/** Text typed in the field, read in `zone` (the zone the field shows). */
export function pickTyped(wall: string, zone: string): PickedTime {
  let at: Date | null = null;
  try {
    if (wall) at = zonedWallTimeToUtc(wall, zone);
  } catch {
    // Not a date and time we can read (a browser briefly reports a five-digit year while it's typed).
  }
  return { at, wall, zone };
}

/** What the field shows in `zone`: the text as typed when it was typed in this zone, otherwise the same moment here. */
export function fieldValue(p: PickedTime, zone: string): string {
  return p.zone === zone || !p.at ? p.wall : utcToZonedWallTime(p.at, zone);
}

const clock = (at: Date, zone: string) => formatInZone(at, zone, { weekday: "short", hour: "numeric", minute: "2-digit" });

/**
 * The notice after the post's zone changed (another account was picked): the post keeps its moment,
 * which now reads as another local time. Null when nothing is picked or the zone hasn't changed.
 */
export function zoneChangeNotice(p: PickedTime, zone: string): string | null {
  if (p.zone === zone || !p.at) return null;
  const shown = `Times now show in ${zoneCity(zone)} time.`;
  const before = clock(p.at, p.zone);
  const now = clock(p.at, zone);
  return before === now ? shown : `${shown} The post keeps its moment: ${before} in ${zoneCity(p.zone)} is ${now} in ${zoneCity(zone)}.`;
}

/**
 * When the typed time doesn't exist in its zone (the hour skipped as the clocks go forward), what it
 * becomes instead: the same distance past the gap. Null for any other time.
 */
export function skippedTimeNotice(p: PickedTime, now: Date = new Date()): string | null {
  // Only for a moment still ahead: while a year is being typed the field briefly holds dates like 0002-….
  if (!p.at || p.at.getTime() <= now.getTime() || wallTimeExists(p.wall, p.zone)) return null;
  const typed = new Date(`${p.wall.slice(0, 16)}:00Z`);
  const time = formatInZone(typed, "UTC", { hour: "numeric", minute: "2-digit" });
  const date = formatInZone(typed, "UTC", { day: "numeric", month: "short" });
  return `There's no ${time} on ${date} in ${zoneCity(p.zone)} (the clocks go forward), so it would go out at ${formatInZone(p.at, p.zone, { hour: "numeric", minute: "2-digit" })}.`;
}
