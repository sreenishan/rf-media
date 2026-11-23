/**
 * Times on the content calendar. The grid lays posts out on the workspace's clock (its days, "today",
 * the time on each chip), but each post has its own zone (postZone: its account's, or the workspace's),
 * and the local time there is what its audience sees. So each item carries both: the workspace time that
 * places it, and its own local time, which a drag keeps and which a tag shows when the two differ.
 */
import { addDaysKey, dayKey, localTimeTag, timeZoneLabel, utcToZonedWallTime, zonedWallTimeToUtc } from "@/lib/time";

export type ItemTimes = {
  /** "YYYY-MM-DDTHH:mm" on the workspace's clock: the day cell, the order within it and the time shown. */
  localTime: string | null;
  /** "YYYY-MM-DDTHH:mm" in the post's own zone: what its audience sees, and what a drag keeps. */
  postTime: string | null;
  /** The post's own local time and place ("9:00 am London") when its zone shows another time, else null. */
  localTag: string | null;
};

/** A post's times for the calendar: on the workspace's clock, and in its own zone. */
export function itemTimes(scheduledAt: Date | null, postTimeZone: string, workspaceTimeZone: string): ItemTimes {
  if (!scheduledAt) return { localTime: null, postTime: null, localTag: null };
  return {
    localTime: utcToZonedWallTime(scheduledAt, workspaceTimeZone),
    postTime: utcToZonedWallTime(scheduledAt, postTimeZone),
    localTag: localTimeTag(scheduledAt, postTimeZone, workspaceTimeZone),
  };
}

/** Whole days from one date key to another: plain date arithmetic between two UTC midnights, which no clock change affects. */
function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * Where a post dragged to another day of the grid lands. It moves by the same number of days in its own
 * zone and keeps its local time there, each date converted on its own, so a London post at 9:00 stays at
 * 9:00 London time when the clocks change in between, whatever the workspace's zone. (Keeping the time
 * on the workspace's clock instead would move it by an hour for its audience whenever the two zones
 * change their clocks on different dates.) Returns the new moment and the workspace day it falls on: the
 * day it was dropped on, except for a post near midnight when the zones' clock changes differ.
 */
export function dropTarget(
  item: Pick<ItemTimes, "localTime" | "postTime"> & { timeZone: string },
  targetDay: string,
  workspaceTimeZone: string,
): { at: Date; day: string } {
  // Every post on the grid has a time; a post without one gets the default planned time on that date.
  const wall =
    item.localTime && item.postTime
      ? `${addDaysKey(item.postTime.slice(0, 10), daysBetween(item.localTime.slice(0, 10), targetDay))}T${item.postTime.slice(11, 16)}`
      : `${targetDay}T10:00`;
  const at = zonedWallTimeToUtc(wall, item.timeZone);
  return { at, day: dayKey(at, workspaceTimeZone) };
}

/**
 * Quick create's planned time ("10:00" on the day clicked), read in the chosen account's zone as Studio
 * will show it, or in the workspace's for "Decide later", with a hint that names that zone.
 */
export function plannedTime(day: string, time: string, account: { timeZone?: string } | undefined, workspaceTimeZone: string) {
  const zone = account?.timeZone ?? workspaceTimeZone;
  const at = zonedWallTimeToUtc(`${day}T${time || "10:00"}`, zone);
  const whose = account && zone !== workspaceTimeZone ? "this account's own time zone" : "the workspace's time zone";
  return { at, zone, hint: `${timeZoneLabel(zone, at)}, ${whose}.` };
}
