"use client";

import * as React from "react";
import { Select } from "@/components/ui/input";
import { timeZoneOptions } from "@/lib/time";

type ZoneChoice = { value: string; label: string };
type ZoneGroup = { label: string; zones: ZoneChoice[] };

const AREA_LABELS: Record<string, string> = { America: "Americas", Atlantic: "Atlantic Ocean", Indian: "Indian Ocean", Pacific: "Pacific Ocean" };

/** "Kolkata (GMT+5:30)", "Buenos Aires, Argentina (GMT-3)": the place, then the offset in force now. */
function choiceLabel(zone: string, now: Date) {
  const place = zone
    .split("/")
    .slice(1)
    .reverse()
    .map((part) => part.replace(/_/g, " "))
    .join(", ");
  try {
    const offset = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" })
      .formatToParts(now)
      .find((p) => p.type === "timeZoneName")?.value;
    return offset ? `${place} (${offset})` : place;
  } catch {
    return place;
  }
}

let cache: { groups: ZoneGroup[]; listed: Set<string> } | null = null;

/** The choices, grouped by region and sorted by place. Built once per page load: about 400 zones. */
function zoneChoices() {
  if (cache) return cache;
  const now = new Date();
  const byArea = new Map<string, ZoneChoice[]>();
  const zones = timeZoneOptions();
  for (const zone of zones) {
    if (zone === "UTC") continue;
    const area = zone.slice(0, zone.indexOf("/"));
    const list = byArea.get(area) ?? [];
    list.push({ value: zone, label: choiceLabel(zone, now) });
    byArea.set(area, list);
  }
  const groups = [...byArea].map(([area, choices]) => ({ label: AREA_LABELS[area] ?? area, zones: choices.sort((a, b) => a.label.localeCompare(b.label)) }));
  cache = { groups, listed: new Set(zones) };
  return cache;
}

/**
 * A time zone picker: every zone the browser knows, under its current IANA name, grouped by region, so
 * nobody can enter an abbreviation or an offset. The list is built after mount, since the server can't
 * know the browser's zones: the server's HTML and the first render show only the current choice, so
 * nothing mismatches when the page hydrates.
 */
export function TimeZoneSelect({
  value,
  onChange,
  follow,
  ...props
}: Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "value" | "onChange" | "children"> & {
  /** A zone name, or "" for the `follow` choice. */
  value: string;
  onChange: (zone: string) => void;
  /** Label of a first choice, with the value "", that follows another zone: "Same as workspace (Asia/Kolkata)". */
  follow?: string;
}) {
  const [choices, setChoices] = React.useState<ReturnType<typeof zoneChoices> | null>(null);
  React.useEffect(() => setChoices(zoneChoices()), []);
  // A saved zone the list doesn't have (typed before there was a picker) stays a choice of its own, so
  // opening the form never swaps it for another zone without anyone noticing.
  const unlisted = !!value && !choices?.listed.has(value);
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} {...props}>
      {follow !== undefined && <option value="">{follow}</option>}
      {unlisted && <option value={value}>{value.replace(/_/g, " ")}</option>}
      {choices && <option value="UTC">UTC</option>}
      {choices?.groups.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.zones.map((z) => (
            <option key={z.value} value={z.value}>
              {z.label}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}

/** Display-only "Local time there" line. Computed after mount (no hydration mismatch); shows nothing while the value isn't a valid zone. */
export function LocalTimePreview({ timezone }: { timezone: string }) {
  const [now, setNow] = React.useState<Date | null>(null);
  React.useEffect(() => setNow(new Date()), []);
  const zone = timezone.trim();
  if (!now || !zone) return null;
  let time: string;
  try {
    time = new Intl.DateTimeFormat("en-IN", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(now);
  } catch {
    return null;
  }
  return <p className="mt-1.5 text-xs text-muted">Local time there: {time}</p>;
}
