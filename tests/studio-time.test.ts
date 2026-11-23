import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import type { WorkspaceContext } from "@/lib/workspace";
import { scoreContent, type ScoreInput } from "@/lib/ai/score";
import { addDaysKey, localTimeTag, nextWeekdayAt, zonedWallTimeToUtc } from "@/lib/time";
import { loadStudioOptions } from "@/app/app/studio/load";
import { fieldValue, pickMoment, pickTyped, skippedTimeNotice, zoneChangeNotice } from "@/app/app/studio/schedule-time";

/** Text with any kind of space as a plain one (some ICU versions put a narrow space before "am"). */
const plain = (s: string | null | undefined) => (s ?? "").replace(/\s/g, " ");

describe("Studio's Schedule for field", () => {
  it("keeps the picked moment when another account changes the zone: India account to London account, and back", () => {
    // 1 Dec 2026 10:00 am on an India account (04:30Z).
    const p = pickMoment("2026-12-01T04:30:00.000Z", "Asia/Kolkata");
    expect(fieldValue(p, "Asia/Kolkata")).toBe("2026-12-01T10:00");
    // On a London account the same moment shows as 4:30 am. (Reading "10:00" again in London would post at 10:00Z, 5½ hours later.)
    expect(fieldValue(p, "Europe/London")).toBe("2026-12-01T04:30");
    expect(p.at!.toISOString()).toBe("2026-12-01T04:30:00.000Z");
    expect(plain(zoneChangeNotice(p, "Europe/London"))).toBe("Times now show in London time. The post keeps its moment: Tue, 10:00 am in Kolkata is Tue, 4:30 am in London.");
    // New York: the evening before.
    expect(fieldValue(p, "America/New_York")).toBe("2026-11-30T23:30");
    expect(plain(zoneChangeNotice(p, "America/New_York"))).toBe("Times now show in New York time. The post keeps its moment: Tue, 10:00 am in Kolkata is Mon, 11:30 pm in New York.");
    // Back on an India-time account: as it was, and no notice.
    expect(fieldValue(p, "Asia/Kolkata")).toBe("2026-12-01T10:00");
    expect(zoneChangeNotice(p, "Asia/Kolkata")).toBeNull();
  });

  it("shows a typed time as typed in its own zone and as the same moment in another: London account to India account", () => {
    // Typed for a London account in summer: 10:00 BST is 09:00Z.
    const p = pickTyped("2027-06-01T10:00", "Europe/London");
    expect(p.at!.toISOString()).toBe("2027-06-01T09:00:00.000Z");
    expect(fieldValue(p, "Asia/Kolkata")).toBe("2027-06-01T14:30");
    expect(plain(zoneChangeNotice(p, "Asia/Kolkata"))).toBe("Times now show in Kolkata time. The post keeps its moment: Tue, 10:00 am in London is Tue, 2:30 pm in Kolkata.");
    expect(fieldValue(p, "Europe/London")).toBe("2027-06-01T10:00");
    // Nothing picked: nothing to move, so no notice; an unreadable entry (a five-digit year mid-typing) can't be scheduled.
    expect(zoneChangeNotice(pickMoment(null, "Asia/Kolkata"), "Europe/London")).toBeNull();
    expect(pickTyped("", "Asia/Kolkata").at).toBeNull();
    expect(pickTyped("20271-03-28T01:30", "Europe/London")).toEqual({ at: null, wall: "20271-03-28T01:30", zone: "Europe/London" });
    // Two zones on the same clock at that moment: only that the zone changed.
    expect(zoneChangeNotice(pickMoment("2026-12-01T10:00:00.000Z", "Europe/London"), "Europe/Lisbon")).toBe("Times now show in Lisbon time.");
  });

  it("keeps the moment across clock changes, also a time in the hour that happens twice", () => {
    // London 25 Oct 2026: 1:30 am happens twice. A post at the second (1:30 GMT, 01:30Z) keeps it; its text alone reads as 00:30Z.
    const second = pickMoment("2026-10-25T01:30:00.000Z", "Europe/London");
    expect(second.wall).toBe("2026-10-25T01:30");
    expect(second.at!.toISOString()).toBe("2026-10-25T01:30:00.000Z");
    expect(pickTyped(second.wall, "Europe/London").at!.toISOString()).toBe("2026-10-25T00:30:00.000Z");
    // New York 1 Nov 2026: the same for 1:30 am EST (06:30Z).
    const ny = pickMoment("2026-11-01T06:30:00.000Z", "America/New_York");
    expect(ny.wall).toBe("2026-11-01T01:30");
    expect(ny.at!.toISOString()).toBe("2026-11-01T06:30:00.000Z");
    // Sun 28 Mar 2027 9:00 am BST on a London post, shown for an India account: 1:30 pm.
    expect(fieldValue(pickMoment("2027-03-28T08:00:00.000Z", "Europe/London"), "Asia/Kolkata")).toBe("2027-03-28T13:30");
    // Sun 14 Mar 2027 9:00 am EDT on a New York post, for a London account: 1:00 pm GMT (London changes two weeks later).
    expect(fieldValue(pickMoment("2027-03-14T13:00:00.000Z", "America/New_York"), "Europe/London")).toBe("2027-03-14T13:00");
  });

  it("says what a typed time that doesn't exist becomes", () => {
    const now = new Date("2027-03-01T00:00:00Z");
    // London 28 Mar 2027: 1:30 am is skipped, so it goes out at 2:30 am BST (01:30Z).
    const london = pickTyped("2027-03-28T01:30", "Europe/London");
    expect(london.at!.toISOString()).toBe("2027-03-28T01:30:00.000Z");
    expect(plain(skippedTimeNotice(london, now))).toBe("There's no 1:30 am on 28 Mar in London (the clocks go forward), so it would go out at 2:30 am.");
    // New York 14 Mar 2027: 2:30 am is skipped, so 3:30 am EDT.
    expect(plain(skippedTimeNotice(pickTyped("2027-03-14T02:30", "America/New_York"), now))).toBe(
      "There's no 2:30 am on 14 Mar in New York (the clocks go forward), so it would go out at 3:30 am.",
    );
    // Times that exist say nothing, the hour that happens twice too, and so does a year still being typed.
    expect(skippedTimeNotice(pickTyped("2027-03-28T02:30", "Europe/London"), now)).toBeNull();
    expect(skippedTimeNotice(pickTyped("2026-10-25T01:30", "Europe/London"), new Date("2026-10-01T00:00:00Z"))).toBeNull();
    expect(skippedTimeNotice(pickTyped("0002-03-28T01:30", "Europe/London"), now)).toBeNull();
  });
});

describe("Studio's suggested times and score, per account", () => {
  afterEach(() => vi.useRealTimers());

  /** A workspace in `timeZone` with one account per zone (null: follows the workspace's), as its owner sees it. */
  async function workspaceWith(timeZone: string, zones: (string | null)[]) {
    const user = await db.user.create({ data: { email: `studio-${Date.now()}-${Math.random()}@studio.test`, name: "Studio Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
    const ws = await db.workspace.create({ data: { name: "Studio WS", ownerUserId: user.id, timezone: timeZone } });
    const accounts = [];
    for (const [i, zone] of zones.entries()) {
      accounts.push(
        await db.socialAccount.create({
          data: { workspaceId: ws.id, platform: "linkedin", platformAccountId: `st-${i}-${Date.now()}-${Math.random()}`, username: `st${i}`, displayName: `ST${i}`, isDemo: true, timezone: zone },
        }),
      );
    }
    const ctx = { user, workspace: ws, role: "owner", memberships: [], can: () => true } as unknown as WorkspaceContext;
    return { ws, accounts, ctx };
  }

  let n = 0;
  const posted = (workspaceId: string, accountId: string, wall: string, zone: string, likes: number) =>
    db.platformPost.create({ data: { workspaceId, socialAccountId: accountId, platformPostId: `st-${n++}-${Math.random()}`, format: "post", publishedAt: zonedWallTimeToUtc(wall, zone), reach: 1000, likes, comments: 0 } });
  /** Evenings at 6:30 pm in `zone` on these dates do best; Monday mornings are ordinary. */
  async function evenings(workspaceId: string, accountId: string, zone: string, dates: string[]) {
    for (const d of dates) await posted(workspaceId, accountId, `${d}T18:30`, zone, 50);
    for (let i = 0; i < 8; i++) await posted(workspaceId, accountId, `${addDaysKey("2026-09-07", 7 * i)}T09:30`, zone, 10);
  }
  const tuesdays = ["2026-10-13", "2026-10-20", "2026-10-27", "2026-11-03", "2026-11-10"]; // across 25 Oct 2026
  const thursdays = ["2026-10-08", "2026-10-15", "2026-10-22", "2026-10-29", "2026-11-05"];
  const labels = (chips: { label: string }[] | undefined) => (chips ?? []).map((c) => c.label);

  const draft: Omit<ScoreInput, "scheduledAt" | "timeZone" | "bestTimes"> = {
    platform: "linkedin", format: "post", goal: "awareness", hook: "New hours", caption: "We now open at 8 am on weekdays, starting Monday.",
    cta: "", hashtags: [], reviewFlags: [], pillarName: null, performance: null, formatLabel: (f) => f,
  };
  const timing = (scheduledAt: Date, timeZone: string, bestTimes: ScoreInput["bestTimes"]) =>
    scoreContent({ ...draft, scheduledAt: scheduledAt.toISOString(), timeZone, bestTimes }).parts.find((p) => p.key === "timing")!;

  it("gives each account its own windows in its zone, fills them in that zone and scores them there (India workspace, London account)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-20T00:00:00Z"));
    const { accounts, ctx } = await workspaceWith("Asia/Kolkata", ["Europe/London", null, "America/New_York"]);
    const [ldn, follows, ny] = accounts;
    await evenings(ctx.workspace.id, ldn!.id, "Europe/London", tuesdays);
    await evenings(ctx.workspace.id, follows!.id, "Asia/Kolkata", thursdays);

    const options = await loadStudioOptions(ctx);
    const zoneOf = (id: string) => options.accounts.find((a) => a.id === id)!.timezone;
    expect([zoneOf(ldn!.id), zoneOf(follows!.id), zoneOf(ny!.id)]).toEqual(["Europe/London", "Asia/Kolkata", "America/New_York"]);
    expect(options.accountBestTimes[ldn!.id]).toEqual([{ day: 2, startHour: 18, label: "Tue 6–9 pm", confidence: expect.any(String) }]);
    expect(labels(options.accountBestTimes[follows!.id])).toEqual(["Thu 6–9 pm"]);
    // Not enough history of its own: no suggestions (not other accounts' windows), and a neutral timing score.
    expect(options.accountBestTimes[ny!.id]).toEqual([]);
    // A post with no account yet gets the pooled list.
    expect(labels(options.bestTimes)).toEqual(["Tue 6–9 pm", "Thu 6–9 pm"]);

    // Mon 23 Nov 2026, noon in India: the London account's chip is Tue 24 Nov 6:00 pm London time (18:00Z),
    // which lists show as 11:30 pm India time, tagged "6:00 pm London".
    const chip = options.accountBestTimes[ldn!.id]![0]!;
    const at = nextWeekdayAt(chip.day, chip.startHour, zoneOf(ldn!.id), new Date("2026-11-23T06:30:00Z"))!;
    expect(at.toISOString()).toBe("2026-11-24T18:00:00.000Z");
    expect(plain(localTimeTag(at, "Europe/London", "Asia/Kolkata"))).toBe("6:00 pm London");
    // Scored in the post's zone with the same windows: in its best window. (In the workspace's zone with the
    // pooled list, as before, the same moment was Tue 11:30 pm: "outside your best windows".)
    expect(timing(at, zoneOf(ldn!.id), options.accountBestTimes[ldn!.id]!).reason).toBe("Scheduled in one of your best windows (Tue 6–9 pm).");
    expect(timing(at, "Asia/Kolkata", options.bestTimes).points).toBe(5);
    expect(timing(at, zoneOf(ny!.id), options.accountBestTimes[ny!.id]!).points).toBe(7);
    // Across 25 Oct 2026 the chip stays 6 pm London: 17:00Z on Tue 20 Oct (BST), 18:00Z on Tue 27 Oct (GMT).
    expect(nextWeekdayAt(2, 18, "Europe/London", new Date("2026-10-19T12:00:00Z"))!.toISOString()).toBe("2026-10-20T17:00:00.000Z");
    expect(nextWeekdayAt(2, 18, "Europe/London", new Date("2026-10-24T12:00:00Z"))!.toISOString()).toBe("2026-10-27T18:00:00.000Z");
  });

  it("does the same the other way round (London workspace, India account)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-20T00:00:00Z"));
    const { accounts, ctx } = await workspaceWith("Europe/London", ["Asia/Kolkata", null]);
    const [indian, follows] = accounts;
    await evenings(ctx.workspace.id, indian!.id, "Asia/Kolkata", thursdays);
    await evenings(ctx.workspace.id, follows!.id, "Europe/London", tuesdays);

    const options = await loadStudioOptions(ctx);
    const zoneOf = (id: string) => options.accounts.find((a) => a.id === id)!.timezone;
    expect([zoneOf(indian!.id), zoneOf(follows!.id)]).toEqual(["Asia/Kolkata", "Europe/London"]);
    expect(labels(options.accountBestTimes[indian!.id])).toEqual(["Thu 6–9 pm"]);
    expect(labels(options.accountBestTimes[follows!.id])).toEqual(["Tue 6–9 pm"]);
    expect(labels(options.bestTimes)).toEqual(["Tue 6–9 pm", "Thu 6–9 pm"]);

    // The India account's chip on Mon 23 Nov 2026 is Thu 26 Nov 6:00 pm India time (12:30Z), not 6:00 pm London time.
    const at = nextWeekdayAt(4, 18, zoneOf(indian!.id), new Date("2026-11-23T12:00:00Z"))!;
    expect(at.toISOString()).toBe("2026-11-26T12:30:00.000Z");
    expect(timing(at, zoneOf(indian!.id), options.accountBestTimes[indian!.id]!).points).toBe(10);
    // The follower's chip is 6:00 pm London time.
    const own = nextWeekdayAt(2, 18, zoneOf(follows!.id), new Date("2026-11-23T12:00:00Z"))!;
    expect(own.toISOString()).toBe("2026-11-24T18:00:00.000Z");
    expect(timing(own, zoneOf(follows!.id), options.accountBestTimes[follows!.id]!).points).toBe(10);
  });
});
