/**
 * Time zone helpers. Instants are stored in UTC.
 *
 * Each post has one zone, postZone(): its account's own zone when the account sets one, otherwise the
 * workspace's. Every wall-clock rule for a post (the time picked in Studio, a recurrence, a plan slot, a
 * best-time window, an automatic or late-post move) is worked out in that zone, one local date at a
 * time (addLocalDays), so daylight saving never shifts it. Pages that list many posts lay them out in
 * the workspace's zone and tag a post's own local time when it differs (localTimeTag).
 */

const DAY_MS = 86_400_000;

function offsetMinutes(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return Math.round((asUtc - instant.getTime()) / 60_000);
}

/**
 * "2026-11-03T18:30" in `timeZone` → the UTC instant. Around a clock change it follows one rule, the
 * same everywhere (Temporal's "compatible"): a time that doesn't exist (in the hour skipped when clocks
 * go forward) moves forward by the length of the gap, and a time that happens twice (in the hour
 * repeated when clocks go back) is the earlier of the two moments.
 */
export function zonedWallTimeToUtc(wall: string, timeZone: string): Date {
  const m = wall.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) throw new Error("Invalid date/time");
  const asUtc = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!);
  // The offsets in force a day before and a day after: any clock change that affects this time lies between them.
  const before = offsetMinutes(new Date(asUtc - DAY_MS), timeZone);
  const after = offsetMinutes(new Date(asUtc + DAY_MS), timeZone);
  const valid = [asUtc - before * 60_000, asUtc - after * 60_000].filter((t) => offsetMinutes(new Date(t), timeZone) * 60_000 === asUtc - t);
  if (valid.length) return new Date(Math.min(...valid));
  // Skipped: read with the offset from before the change, which lands just after the gap.
  return new Date(asUtc - before * 60_000);
}

/** UTC Date → "YYYY-MM-DDTHH:mm" wall time in `timeZone` (for datetime-local inputs). */
export function utcToZonedWallTime(date: Date, timeZone: string): string {
  const shifted = new Date(date.getTime() + offsetMinutes(date, timeZone) * 60_000);
  return shifted.toISOString().slice(0, 16);
}

/** Calendar day key (YYYY-MM-DD) of an instant in `timeZone`. */
export function dayKey(date: Date, timeZone: string): string {
  return utcToZonedWallTime(date, timeZone).slice(0, 10);
}

/** Whether a wall time exists in `timeZone`: false in the hour skipped when the clocks go forward. */
export function wallTimeExists(wall: string, timeZone: string): boolean {
  return utcToZonedWallTime(zonedWallTimeToUtc(wall, timeZone), timeZone) === wall.slice(0, 16);
}

/** A date key ("YYYY-MM-DD") moved by `days` days. Plain date arithmetic: no zone, no clock changes. */
export function addDaysKey(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

/**
 * The same local time `days` days later (or earlier, when negative) in `timeZone`. Never a fixed 24 hours
 * a day: across a clock change the local time stays, so 10:00 stays 10:00 for the audience.
 */
export function addLocalDays(instant: Date, days: number, timeZone: string): Date {
  const wall = utcToZonedWallTime(instant, timeZone);
  const moved = zonedWallTimeToUtc(`${addDaysKey(wall.slice(0, 10), days)}T${wall.slice(11, 16)}`, timeZone);
  // Wall times stop at the minute: the seconds carry over as they were, so only the date changes.
  return new Date(moved.getTime() + (((instant.getTime() % 60_000) + 60_000) % 60_000));
}

/**
 * The first moment after `after` when it is `hour`:00 on weekday `day` (0 = Sunday, as getUTCDay) in
 * `timeZone`, at most a week ahead: where a best-time window such as "Sun 9 am–12 pm" next starts. It
 * steps through local dates, not 24-hour blocks, so the day the clocks go forward is never skipped.
 */
export function nextWeekdayAt(day: number, hour: number, timeZone: string, after: Date): Date | null {
  const today = dayKey(after, timeZone);
  for (let i = 0; i <= 7; i++) {
    const date = addDaysKey(today, i);
    if (new Date(`${date}T12:00:00Z`).getUTCDay() !== day) continue;
    const at = zonedWallTimeToUtc(`${date}T${String(hour).padStart(2, "0")}:00`, timeZone);
    if (at.getTime() > after.getTime()) return at;
  }
  return null;
}

/** A post's time zone: its account's own zone when the account sets one, otherwise the workspace's. */
export function postZone(account: { timezone?: string | null } | null | undefined, workspaceTimeZone: string): string {
  return account?.timezone || workspaceTimeZone;
}

/**
 * Old names for zones that browsers and Node still report (India's above all), mapped to the current
 * IANA name, so the same zone is never stored under two names. Chrome and Node (ICU) report and list
 * the old names, while other browsers use the current ones; mapping both keeps the zone picker's names
 * the same in every browser and on the server.
 */
const ZONE_ALIASES: Record<string, string> = {
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Dacca": "Asia/Dhaka",
  "Asia/Thimbu": "Asia/Thimphu",
  "Asia/Ulan_Bator": "Asia/Ulaanbaatar",
  "Europe/Kiev": "Europe/Kyiv",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "America/Catamarca": "America/Argentina/Catamarca",
  "America/Cordoba": "America/Argentina/Cordoba",
  "America/Jujuy": "America/Argentina/Jujuy",
  "America/Mendoza": "America/Argentina/Mendoza",
  "America/Indianapolis": "America/Indiana/Indianapolis",
  "America/Louisville": "America/Kentucky/Louisville",
  "America/Godthab": "America/Nuuk",
  "America/Coral_Harbour": "America/Atikokan",
  "Africa/Asmera": "Africa/Asmara",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Pacific/Truk": "Pacific/Chuuk",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Enderbury": "Pacific/Kanton",
};

/**
 * The canonical IANA name for a zone someone typed or a browser reported, or null when it isn't one.
 * Accepts Area/Location names in any case, with spaces trimmed, and UTC. Refuses abbreviations ("EST",
 * "IST") and offsets ("GMT+5:30"): Intl accepts some of them, but they ignore daylight saving or mean
 * different zones in different countries.
 */
export function canonicalTimeZone(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  if (/^(utc|gmt|etc\/utc|etc\/gmt|universal|zulu)$/i.test(raw)) return "UTC";
  if (!/^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+$/.test(raw) || /^etc\//i.test(raw)) return null;
  let resolved: string;
  try {
    resolved = new Intl.DateTimeFormat("en-US", { timeZone: raw }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
  return ZONE_ALIASES[resolved] ?? resolved;
}

/** Common zones, for a zone picker in a browser too old to list them all. */
const COMMON_ZONES = ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "America/New_York", "America/Los_Angeles", "Australia/Sydney"];

/**
 * Every zone this runtime knows, for a zone picker: Area/Location names from Intl.supportedValuesOf
 * under their current names (each equal to its canonicalTimeZone), sorted, plus UTC.
 */
export function timeZoneOptions(): string[] {
  let names: string[];
  try {
    names = Intl.supportedValuesOf("timeZone");
  } catch {
    names = COMMON_ZONES;
  }
  const zones = new Set(["UTC"]);
  // The listed names are this runtime's own canonical names, so only the alias map applies (no Intl lookup per name).
  for (const name of names) if (/^[A-Za-z]+\/[A-Za-z0-9_+/-]+$/.test(name) && !/^etc\//i.test(name)) zones.add(ZONE_ALIASES[name] ?? name);
  return [...zones].sort();
}

export function formatInZone(date: Date | string, timeZone: string, opts: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" }) {
  return new Intl.DateTimeFormat("en-IN", { ...opts, timeZone }).format(new Date(date));
}

/** The zone's abbreviation or offset at that moment ("BST", "GMT+5:30"). */
function zoneAbbreviation(at: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value;
}

/** A time as people read it in notes, with its zone named ("1 Dec 2026, 10:00 am (GMT+5:30)"), since other pages may show another zone. */
export function formatWithZone(date: Date | string, timeZone: string, opts?: Intl.DateTimeFormatOptions) {
  const d = new Date(date);
  const zone = zoneAbbreviation(d, timeZone);
  return `${formatInZone(d, timeZone, opts)}${zone ? ` (${zone})` : ""}`;
}

/** "Europe/London (BST)": the zone's name, with the abbreviation in force at `at` (the time being shown, not today). */
export function timeZoneLabel(timeZone: string, at: Date = new Date()) {
  const name = zoneAbbreviation(at, timeZone);
  return `${timeZone.replace(/_/g, " ")}${name ? ` (${name})` : ""}`;
}

/**
 * The zone's label for a page that shows many times (a calendar month, a queue): each abbreviation in
 * force at those times, in time order, so a month that spans a clock change says so ("Europe/London
 * (GMT+1 / GMT)" for October). With no times, the label for now.
 */
export function timeZoneLabelFor(timeZone: string, instants: readonly (Date | string)[]) {
  if (!instants.length) return timeZoneLabel(timeZone);
  // One formatter for every time: a calendar asks about each of its 42 days.
  const format = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" });
  const names = new Set<string>();
  for (const at of instants.map((i) => new Date(i)).sort((a, b) => a.getTime() - b.getTime())) {
    const name = format.formatToParts(at).find((p) => p.type === "timeZoneName")?.value;
    if (name) names.add(name);
  }
  return `${timeZone.replace(/_/g, " ")}${names.size ? ` (${[...names].join(" / ")})` : ""}`;
}

/** The zone's city, for short tags: "Europe/London" → "London", "America/Argentina/Buenos_Aires" → "Buenos Aires". */
export function zoneCity(timeZone: string) {
  return (timeZone.split("/").pop() ?? timeZone).replace(/_/g, " ");
}

/**
 * For pages that show many posts on the workspace's clock: the post's own local time and place
 * ("9:00 am London") when its zone shows a different time at that moment, otherwise null.
 */
export function localTimeTag(at: Date | string, postTimeZone: string, viewTimeZone: string): string | null {
  const d = new Date(at);
  if (postTimeZone === viewTimeZone || offsetMinutes(d, postTimeZone) === offsetMinutes(d, viewTimeZone)) return null;
  return `${formatInZone(d, postTimeZone, { hour: "numeric", minute: "2-digit" })} ${zoneCity(postTimeZone)}`;
}
