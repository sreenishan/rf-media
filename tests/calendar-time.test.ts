import { describe, expect, it } from "vitest";
import { dropTarget, itemTimes, plannedTime } from "@/app/app/calendar/calendar-time";
import { utcToZonedWallTime, zonedWallTimeToUtc } from "@/lib/time";

/** A calendar item for a post at `at` whose zone is `zone`, in a workspace in `ws`, as the calendar page builds it. */
const item = (at: string, zone: string, ws: string) => ({ ...itemTimes(new Date(at), zone, ws), timeZone: zone });
/** Drags that post onto the grid day `to`: the new moment, and the workspace day it now shows on. */
const drop = (at: string, zone: string, ws: string, to: string) => {
  const r = dropTarget(item(at, zone, ws), to, ws);
  return { at: r.at.toISOString(), day: r.day };
};
/** What the old drag did: keep the time on the workspace's clock and convert it in the workspace's zone. */
const oldDrop = (at: string, ws: string, to: string) => zonedWallTimeToUtc(`${to}T${utcToZonedWallTime(new Date(at), ws).slice(11, 16)}`, ws).toISOString();

describe("calendar items", () => {
  it("place each post on the workspace's clock and carry its own zone and local time", () => {
    // India workspace, London account: 9:00 am London on Fri 26 Mar 2027 shows at 2:30 pm, tagged with London's time.
    expect(item("2027-03-26T09:00:00Z", "Europe/London", "Asia/Kolkata")).toEqual({
      localTime: "2027-03-26T14:30",
      postTime: "2027-03-26T09:00",
      localTag: "9:00 am London",
      timeZone: "Europe/London",
    });
    // The reverse: a London workspace with an India account shows 10:00 am IST at 4:30 am, tagged with Kolkata's time.
    expect(item("2027-03-26T04:30:00Z", "Asia/Kolkata", "Europe/London")).toMatchObject({ localTime: "2027-03-26T04:30", postTime: "2027-03-26T10:00", localTag: "10:00 am Kolkata" });
    // An account that follows the workspace: one time, no tag.
    expect(item("2027-03-26T04:30:00Z", "Asia/Kolkata", "Asia/Kolkata")).toMatchObject({ localTime: "2027-03-26T10:00", postTime: "2027-03-26T10:00", localTag: null });
    // The post's own date can differ from the day it shows on: 8:00 pm Mon 7 Dec in New York is Tue 8 Dec in India.
    expect(item("2026-12-08T01:00:00Z", "America/New_York", "Asia/Kolkata")).toMatchObject({ localTime: "2026-12-08T06:30", postTime: "2026-12-07T20:00", localTag: "8:00 pm New York" });
    expect(itemTimes(null, "Europe/London", "Asia/Kolkata")).toEqual({ localTime: null, postTime: null, localTag: null });
  });
});

describe("calendar drag", () => {
  it("keeps the post's local time in its own zone when the clocks change in spring (two-zone workspaces)", () => {
    // India workspace, London account: Fri 26 Mar 2027 9:00 GMT dragged to Mon 29 Mar stays 9:00 London time (BST, 08:00Z).
    expect(drop("2027-03-26T09:00:00Z", "Europe/London", "Asia/Kolkata", "2027-03-29")).toEqual({ at: "2027-03-29T08:00:00.000Z", day: "2027-03-29" });
    // The old drag kept 2:30 pm India time, which is 10:00 am in London after the change: an hour late for its audience.
    expect(oldDrop("2027-03-26T09:00:00Z", "Asia/Kolkata", "2027-03-29")).toBe("2027-03-29T09:00:00.000Z");
    // London workspace, India account: 10:00 am IST stays 10:00 am IST (04:30Z), though it now shows at 5:30 am London time.
    expect(drop("2027-03-26T04:30:00Z", "Asia/Kolkata", "Europe/London", "2027-03-29")).toEqual({ at: "2027-03-29T04:30:00.000Z", day: "2027-03-29" });
    expect(oldDrop("2027-03-26T04:30:00Z", "Europe/London", "2027-03-29")).toBe("2027-03-29T03:30:00.000Z");
    // New York workspace, India account, across 14 Mar 2027: 7:00 pm IST stays 7:00 pm IST.
    expect(drop("2027-03-12T13:30:00Z", "Asia/Kolkata", "America/New_York", "2027-03-15")).toEqual({ at: "2027-03-15T13:30:00.000Z", day: "2027-03-15" });
  });

  it("keeps the post's local time when the clocks go back in autumn", () => {
    // India workspace, London account: Sat 24 Oct 2026 9:00 BST to Mon 26 Oct is 9:00 GMT (09:00Z).
    expect(drop("2026-10-24T08:00:00Z", "Europe/London", "Asia/Kolkata", "2026-10-26")).toEqual({ at: "2026-10-26T09:00:00.000Z", day: "2026-10-26" });
    // India workspace, New York account: Fri 30 Oct 2026 9:00 EDT to Mon 2 Nov is 9:00 EST (14:00Z).
    expect(drop("2026-10-30T13:00:00Z", "America/New_York", "Asia/Kolkata", "2026-11-02")).toEqual({ at: "2026-11-02T14:00:00.000Z", day: "2026-11-02" });
    // New York workspace, London account, in the week the two zones are four hours apart: 9:00 London stays 9:00 London.
    expect(drop("2026-10-23T08:00:00Z", "Europe/London", "America/New_York", "2026-10-30")).toEqual({ at: "2026-10-30T09:00:00.000Z", day: "2026-10-30" });
    expect(oldDrop("2026-10-23T08:00:00Z", "America/New_York", "2026-10-30")).toBe("2026-10-30T08:00:00.000Z");
  });

  it("moves by whole days of the post's own calendar, in either direction", () => {
    // Shown on Tue 8 Dec (India), dropped on Wed 9 Dec: one day later in New York, Tue 8 Dec 8:00 pm.
    const r = drop("2026-12-08T01:00:00Z", "America/New_York", "Asia/Kolkata", "2026-12-09");
    expect(r).toEqual({ at: "2026-12-09T01:00:00.000Z", day: "2026-12-09" });
    expect(utcToZonedWallTime(new Date(r.at), "America/New_York")).toBe("2026-12-08T20:00");
    // Back across 28 Mar 2027: Mon 9:00 BST to Fri 9:00 GMT.
    expect(drop("2027-03-29T08:00:00Z", "Europe/London", "Asia/Kolkata", "2027-03-26")).toEqual({ at: "2027-03-26T09:00:00.000Z", day: "2027-03-26" });
    // A post that follows an India workspace moves by exactly a week.
    expect(drop("2026-11-23T04:30:00Z", "Asia/Kolkata", "Asia/Kolkata", "2026-11-30")).toEqual({ at: "2026-11-30T04:30:00.000Z", day: "2026-11-30" });
  });

  it("says which workspace day the post lands on when its local time crosses midnight there", () => {
    // 6:45 pm London on Fri 23 Oct 2026 is 11:15 pm in India. Three days later London is on GMT, so 6:45 pm
    // London is 12:15 am Tue 27 Oct in India: it shows on the 27th, not the Monday it was dropped on.
    expect(item("2026-10-23T17:45:00Z", "Europe/London", "Asia/Kolkata").localTime).toBe("2026-10-23T23:15");
    expect(drop("2026-10-23T17:45:00Z", "Europe/London", "Asia/Kolkata", "2026-10-26")).toEqual({ at: "2026-10-26T18:45:00.000Z", day: "2026-10-27" });
  });

  it("follows the one clock-change rule for a time that's skipped or repeated on the new date", () => {
    // 1:30 am dropped on 28 Mar 2027 in London doesn't exist: 2:30 am BST. 2:30 am on 14 Mar 2027 in New York: 3:30 am EDT.
    expect(drop("2027-03-26T01:30:00Z", "Europe/London", "Europe/London", "2027-03-28")).toEqual({ at: "2027-03-28T01:30:00.000Z", day: "2027-03-28" });
    expect(drop("2027-03-12T07:30:00Z", "America/New_York", "America/New_York", "2027-03-14")).toEqual({ at: "2027-03-14T07:30:00.000Z", day: "2027-03-14" });
    // 1:30 am on 25 Oct 2026 in London happens twice: the earlier one (BST).
    expect(drop("2026-10-23T00:30:00Z", "Europe/London", "Europe/London", "2026-10-25")).toEqual({ at: "2026-10-25T00:30:00.000Z", day: "2026-10-25" });
  });

  it("gives a post with no time yet the default planned time in its own zone", () => {
    expect(dropTarget({ localTime: null, postTime: null, timeZone: "Europe/London" }, "2026-12-01", "Asia/Kolkata")).toEqual({ at: new Date("2026-12-01T10:00:00Z"), day: "2026-12-01" });
  });
});

describe("Quick create", () => {
  it("reads the planned time in the chosen account's zone and names it", () => {
    // India workspace, London account: 10:00 on 1 Dec 2026 is 10:00 London time (the old code stored 04:30Z).
    expect(plannedTime("2026-12-01", "10:00", { timeZone: "Europe/London" }, "Asia/Kolkata")).toEqual({
      at: new Date("2026-12-01T10:00:00Z"),
      zone: "Europe/London",
      hint: "Europe/London (GMT), this account's own time zone.",
    });
    // London workspace, India account: 10:00 IST.
    expect(plannedTime("2026-12-01", "10:00", { timeZone: "Asia/Kolkata" }, "Europe/London")).toEqual({
      at: new Date("2026-12-01T04:30:00Z"),
      zone: "Asia/Kolkata",
      hint: "Asia/Kolkata (GMT+5:30), this account's own time zone.",
    });
    // An account that follows the workspace, and "Decide later": the workspace's zone.
    for (const account of [{ timeZone: "Asia/Kolkata" }, undefined]) {
      expect(plannedTime("2026-12-01", "10:00", account, "Asia/Kolkata")).toEqual({
        at: new Date("2026-12-01T04:30:00Z"),
        zone: "Asia/Kolkata",
        hint: "Asia/Kolkata (GMT+5:30), the workspace's time zone.",
      });
    }
    // An empty time field means the default 10:00.
    expect(plannedTime("2026-12-01", "", { timeZone: "Europe/London" }, "Asia/Kolkata").at.toISOString()).toBe("2026-12-01T10:00:00.000Z");
  });

  it("converts each date on its own around clock changes, with that date's offset in the hint", () => {
    const at = (day: string, zone: string) => plannedTime(day, "10:00", { timeZone: zone }, "Asia/Kolkata");
    expect(at("2026-10-24", "Europe/London")).toMatchObject({ at: new Date("2026-10-24T09:00:00Z"), hint: "Europe/London (GMT+1), this account's own time zone." });
    expect(at("2026-10-25", "Europe/London")).toMatchObject({ at: new Date("2026-10-25T10:00:00Z"), hint: "Europe/London (GMT), this account's own time zone." });
    expect(at("2027-03-27", "Europe/London").at.toISOString()).toBe("2027-03-27T10:00:00.000Z");
    expect(at("2027-03-28", "Europe/London").at.toISOString()).toBe("2027-03-28T09:00:00.000Z");
    expect(at("2026-10-31", "America/New_York")).toMatchObject({ at: new Date("2026-10-31T14:00:00Z"), hint: "America/New York (EDT), this account's own time zone." });
    expect(at("2026-11-01", "America/New_York")).toMatchObject({ at: new Date("2026-11-01T15:00:00Z"), hint: "America/New York (EST), this account's own time zone." });
    expect(at("2027-03-14", "America/New_York").at.toISOString()).toBe("2027-03-14T14:00:00.000Z");
  });
});
