import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// setRecurrence runs as `viewer.ctx`. revalidatePath needs a Next.js request, so it does nothing here.
const viewer = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("next/cache", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/cache")>()), revalidatePath: () => undefined }));
vi.mock("@/lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace")>()),
  authorize: async () => viewer.ctx,
  getWorkspaceContext: async () => viewer.ctx,
}));

import { db } from "@/lib/db";
import { describeRecurrence, occurrences } from "@/lib/recurrence";
import { runRecurringPosts } from "@/lib/recurrence-run";
import { setRecurrence } from "@/app/app/content/actions";
import { loadStudioItem } from "@/app/app/studio/load";

const tz = "Asia/Kolkata";
const ist = (wall: string) => new Date(`${wall}+05:30`);
const moments = (list: { at: Date }[]) => list.map((o) => o.at.toISOString());
/** Text with any kind of space as a plain one (some ICU versions put a narrow space before "am"). */
const plain = (s: string | null | undefined) => (s ?? "").replace(/\s/g, " ");

describe("recurrence rules", () => {
  it("repeats weekly at the same local time, within the window, each copy with its local date", () => {
    const out = occurrences(ist("2026-11-05T09:00:00"), "weekly", { from: ist("2026-11-05T10:00:00"), to: ist("2026-11-25T00:00:00"), timeZone: tz });
    expect(out).toEqual([
      { at: ist("2026-11-12T09:00:00"), day: "2026-11-12" },
      { at: ist("2026-11-19T09:00:00"), day: "2026-11-19" },
    ]);
  });

  it("keeps the local time across a daylight-saving change", () => {
    // New York: 9:00 EDT on 26 Oct, then 9:00 EST on 2 Nov (a different UTC hour).
    const ny = occurrences(new Date("2026-10-26T13:00:00Z"), "weekly", { from: new Date("2026-10-27T00:00:00Z"), to: new Date("2026-11-03T00:00:00Z"), timeZone: "America/New_York" });
    expect(moments(ny)).toEqual(["2026-11-02T14:00:00.000Z"]);
    // London: 9:00 BST on Mon 19 Oct, then 9:00 GMT once the clocks go back on 25 Oct.
    const london = occurrences(new Date("2026-10-19T08:00:00Z"), "weekly", { from: new Date("2026-10-20T00:00:00Z"), to: new Date("2026-11-03T00:00:00Z"), timeZone: "Europe/London" });
    expect(london).toEqual([
      { at: new Date("2026-10-26T09:00:00Z"), day: "2026-10-26" },
      { at: new Date("2026-11-02T09:00:00Z"), day: "2026-11-02" },
    ]);
    // And when the clocks go forward: 9:00 am stays 9:00 am (London 28 Mar 2027, New York 14 Mar 2027).
    expect(moments(occurrences(new Date("2027-03-22T09:00:00Z"), "weekly", { from: new Date("2027-03-23T00:00:00Z"), to: new Date("2027-03-30T00:00:00Z"), timeZone: "Europe/London" }))).toEqual([
      "2027-03-29T08:00:00.000Z",
    ]);
    expect(moments(occurrences(new Date("2027-03-08T14:00:00Z"), "weekly", { from: new Date("2027-03-09T00:00:00Z"), to: new Date("2027-03-16T00:00:00Z"), timeZone: "America/New_York" }))).toEqual([
      "2027-03-15T13:00:00.000Z",
    ]);
    // Sundays at 1:30 am London: on 28 Mar 2027 that hour is skipped, so the copy is at 2:30 am, still dated 28 Mar.
    expect(occurrences(new Date("2027-03-21T01:30:00Z"), "weekly", { from: new Date("2027-03-22T00:00:00Z"), to: new Date("2027-04-05T00:00:00Z"), timeZone: "Europe/London" })).toEqual([
      { at: new Date("2027-03-28T01:30:00Z"), day: "2027-03-28" },
      { at: new Date("2027-04-04T00:30:00Z"), day: "2027-04-04" },
    ]);
  });

  it("moves the 31st to the last day of shorter months", () => {
    const out = occurrences(ist("2026-01-31T18:00:00"), "monthly", { from: ist("2026-01-31T19:00:00"), to: ist("2026-05-01T00:00:00"), timeZone: tz });
    expect(out.map((o) => o.day)).toEqual(["2026-02-28", "2026-03-31", "2026-04-30"]);
    expect(moments(out)).toEqual(["2026-02-28", "2026-03-31", "2026-04-30"].map((d) => ist(`${d}T18:00:00`).toISOString()));
  });

  it("stops at the end of the end date in the post's zone (inclusive)", () => {
    expect(occurrences(ist("2026-11-05T09:00:00"), "weekly", { from: ist("2026-11-05T10:00:00"), to: ist("2026-12-31T00:00:00"), until: "2026-11-19", timeZone: tz })).toHaveLength(2);
    // Thursdays at 10 pm in New York: 31 Dec at 10 pm is already 1 Jan in UTC and in India, and still counts.
    const ny = occurrences(new Date("2026-12-11T03:00:00Z"), "weekly", { from: new Date("2026-12-11T04:00:00Z"), to: new Date("2027-01-15T00:00:00Z"), until: "2026-12-31", timeZone: "America/New_York" });
    expect(ny.map((o) => o.day)).toEqual(["2026-12-17", "2026-12-24", "2026-12-31"]);
    // Fridays at 10 am in Auckland: 1 Jan at 10 am is still 31 Dec in UTC, and doesn't count.
    const nz = occurrences(new Date("2026-12-17T21:00:00Z"), "weekly", { from: new Date("2026-12-18T00:00:00Z"), to: new Date("2027-01-15T00:00:00Z"), until: "2026-12-31", timeZone: "Pacific/Auckland" });
    expect(nz.map((o) => o.day)).toEqual(["2026-12-25"]);
  });

  it("never returns the original post's own date", () => {
    const base = ist("2026-11-05T09:00:00");
    expect(occurrences(base, "weekly", { from: new Date(base.getTime() - 86400_000), to: new Date(base.getTime() + 86400_000), timeZone: tz })).toEqual([]);
  });

  it("describes the repeat in the post's zone, naming it, with the end date as picked", () => {
    // 08:00 UTC is 1:30 pm in an India workspace, but this post's audience is in London.
    expect(plain(describeRecurrence("weekly", { base: new Date("2026-10-19T08:00:00Z"), until: "2026-12-31", timeZone: "Europe/London" }))).toBe(
      "Repeats every Monday at 9:00 am London time until 31 Dec 2026",
    );
    expect(plain(describeRecurrence("monthly", { base: ist("2026-01-31T18:00:00"), until: null, timeZone: tz }))).toBe(
      "Repeats on the 31st of every month (the last day in shorter months) at 6:00 pm Kolkata time",
    );
    // Stored at 12:00 UTC, an Auckland end date is 1 Jan there; it still reads as the date picked.
    expect(describeRecurrence("weekly", { base: null, until: "2026-12-31", timeZone: "Pacific/Auckland" })).toBe("Repeats every week until 31 Dec 2026");
    expect(describeRecurrence(null, { base: null, until: null, timeZone: tz })).toBeNull();
  });
});

let ownerId: string;
let made = 0;

beforeAll(async () => {
  ownerId = (await db.user.create({ data: { email: `rec-${Date.now()}@recurring.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } })).id;
});

afterEach(() => {
  vi.useRealTimers();
});

/** A workspace on a long trial (so it may create content at any test date), owned by the test user. */
async function workspace(timezone: string) {
  const ws = await db.workspace.create({ data: { name: `Recurring ${++made}`, ownerUserId: ownerId, timezone } });
  await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: ownerId, role: "owner" } });
  await db.subscription.create({ data: { workspaceId: ws.id, planId: "growth", status: "trialing", currentPeriodStart: new Date("2026-01-01T00:00:00Z"), currentPeriodEnd: new Date("2030-01-01T00:00:00Z") } });
  return ws;
}

function account(workspaceId: string, timezone: string | null) {
  made++;
  return db.socialAccount.create({ data: { workspaceId, platform: "linkedin", platformAccountId: `rec-${Date.now()}-${made}`, username: `rec${made}`, displayName: `Account ${made}`, timezone } });
}

function weeklyPost(workspaceId: string, socialAccountId: string | null, scheduledAt: string) {
  return db.contentItem.create({
    data: { workspaceId, createdById: ownerId, socialAccountId, title: "Monday special", caption: "Fresh bread", status: "scheduled", scheduledAt: new Date(scheduledAt), recurrence: "weekly" },
  });
}

const copiesOf = (sourceId: string) => db.contentItem.findMany({ where: { recurrenceSourceId: sourceId }, orderBy: { scheduledAt: "asc" } });

describe("recurring post copies (database)", () => {
  it("creates one draft copy per upcoming week, never scheduled, and only once", async () => {
    const now = new Date();
    const ws = await workspace(tz);
    const src = await db.contentItem.create({
      data: { workspaceId: ws.id, createdById: ownerId, title: "Sunday special", caption: "Fresh bread this Sunday", status: "scheduled", scheduledAt: new Date(now.getTime() + 86400_000), recurrence: "weekly" },
    });
    await runRecurringPosts(now);
    const copies = await copiesOf(src.id);
    // The original is 1 day out; the next weeks are 8 and 15 days out, and only 8 is within the 14-day horizon.
    expect(copies).toHaveLength(1);
    expect(copies.every((c) => c.status === "draft")).toBe(true);
    expect(copies[0]!.caption).toBe("Fresh bread this Sunday");
    // Each copy is keyed by its local date, stored at 12:00 UTC.
    expect(copies[0]!.recurrenceOccurrence!.toISOString()).toMatch(/T12:00:00\.000Z$/);
    expect(await db.notification.count({ where: { workspaceId: ws.id, type: "recurring_post" } })).toBe(copies.length);

    await runRecurringPosts(now);
    expect(await db.contentItem.count({ where: { recurrenceSourceId: src.id } })).toBe(copies.length);
  });

  it("follows a London account's clock in an India workspace across 25 Oct 2026, and the reverse", async () => {
    const now = new Date("2026-10-20T00:00:00Z");
    // Monday 9:00 am London (BST) for a London account in an India workspace.
    const india = await workspace(tz);
    const london = await account(india.id, "Europe/London");
    const src = await weeklyPost(india.id, london.id, "2026-10-19T08:00:00Z");
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 2, recurringPostsFailed: 0 });
    const copies = await copiesOf(src.id);
    // Still 9:00 am in London after the clocks go back (the workspace's zone would have given 8:00 am).
    expect(copies.map((c) => c.scheduledAt!.toISOString())).toEqual(["2026-10-26T09:00:00.000Z", "2026-11-02T09:00:00.000Z"]);
    expect(copies.map((c) => c.recurrenceOccurrence!.toISOString())).toEqual(["2026-10-26T12:00:00.000Z", "2026-11-02T12:00:00.000Z"]);
    const notes = await db.notification.findMany({ where: { workspaceId: india.id, type: "recurring_post" } });
    expect(notes.map((n) => plain(n.body)).sort()).toEqual([
      "A copy is planned for Mon, 2 Nov, 9:00 am (GMT). It's a draft until you schedule it.",
      "A copy is planned for Mon, 26 Oct, 9:00 am (GMT). It's a draft until you schedule it.",
    ]);
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 0, recurringDraftsMoved: 0 });

    // Monday 9:00 am India time for an India account in a London workspace: India has no daylight saving,
    // so the copies stay at 03:30 UTC (the workspace's zone would have moved them to 10:00 am India time).
    const uk = await workspace("Europe/London");
    const mumbai = await account(uk.id, "Asia/Kolkata");
    const src2 = await weeklyPost(uk.id, mumbai.id, "2026-10-19T03:30:00Z");
    await runRecurringPosts(now, { sourceId: src2.id });
    expect((await copiesOf(src2.id)).map((c) => c.scheduledAt!.toISOString())).toEqual(["2026-10-26T03:30:00.000Z", "2026-11-02T03:30:00.000Z"]);
    const ukNotes = await db.notification.findMany({ where: { workspaceId: uk.id, type: "recurring_post" } });
    expect(ukNotes.map((n) => plain(n.body)).sort()).toEqual([
      "A copy is planned for Mon, 2 Nov, 9:00 am (GMT+5:30). It's a draft until you schedule it.",
      "A copy is planned for Mon, 26 Oct, 9:00 am (GMT+5:30). It's a draft until you schedule it.",
    ]);
  });

  it("matches copies by date: a moved post or a zone change moves untouched copies and never makes a second one", async () => {
    const now = new Date("2026-10-20T00:00:00Z");
    const india = await workspace(tz);
    const london = await account(india.id, "Europe/London");
    const src = await weeklyPost(india.id, london.id, "2026-10-19T08:00:00Z");
    // Copies as the old code made them: at 1:30 pm India time (08:00 UTC), keyed by that moment.
    const legacy = (at: string) =>
      db.contentItem.create({
        data: { workspaceId: india.id, createdById: ownerId, socialAccountId: london.id, title: "Monday special", status: "draft", scheduledAt: new Date(at), recurrenceSourceId: src.id, recurrenceOccurrence: new Date(at) },
      });
    const untouched = await legacy("2026-10-26T08:00:00Z");
    const edited = await legacy("2026-11-02T08:00:00Z");
    // Someone edits the second copy a minute after it was made.
    await db.contentItem.update({ where: { id: edited.id }, data: { caption: "Someone's own words for this week", updatedAt: new Date(edited.createdAt.getTime() + 60_000) } });
    await db.notification.create({ data: { workspaceId: india.id, userId: ownerId, type: "recurring_post", title: "Recurring post ready to review", body: "A copy is planned for Mon, 26 Oct, 1:30 pm.", link: `/app/studio/${untouched.id}` } });

    // Now worked out in London: 9:00 am GMT. The untouched copy moves; the edited one keeps its time.
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 0, recurringDraftsMoved: 1 });
    let copies = await db.contentItem.findMany({ where: { recurrenceSourceId: src.id } });
    expect(copies).toHaveLength(2);
    const moved = copies.find((c) => c.id === untouched.id)!;
    const kept = copies.find((c) => c.id === edited.id)!;
    expect(moved.scheduledAt!.toISOString()).toBe("2026-10-26T09:00:00.000Z");
    expect(kept.scheduledAt!.toISOString()).toBe("2026-11-02T08:00:00.000Z");
    // Both now carry their date as their key; the moved copy still counts as untouched.
    expect([moved, kept].map((c) => c.recurrenceOccurrence!.toISOString())).toEqual(["2026-10-26T12:00:00.000Z", "2026-11-02T12:00:00.000Z"]);
    expect(moved.updatedAt.getTime()).toBe(moved.createdAt.getTime());
    const notes = await db.notification.findMany({ where: { workspaceId: india.id, type: "recurring_post" } });
    expect(notes.map((n) => plain(n.body))).toEqual(["A copy is planned for Mon, 26 Oct, 9:00 am (GMT). It's a draft until you schedule it."]);
    expect(plain((await db.contentActivity.findFirstOrThrow({ where: { contentItemId: untouched.id, action: "edited", actorUserId: null } })).note)).toBe(
      "Moved to 26 Oct 2026, 9:00 am (GMT) to follow the recurring post.",
    );

    // The original post moves to 10:00 am London: the untouched copy follows, nothing doubles.
    await db.contentItem.update({ where: { id: src.id }, data: { scheduledAt: new Date("2026-10-19T09:00:00Z") } });
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 0, recurringDraftsMoved: 1 });
    copies = await copiesOf(src.id);
    expect(copies.map((c) => [c.id, c.scheduledAt!.toISOString()])).toEqual([
      [untouched.id, "2026-10-26T10:00:00.000Z"],
      [edited.id, "2026-11-02T08:00:00.000Z"],
    ]);

    // The account goes back to the workspace's zone: Mondays at 2:30 pm India time (09:00 UTC). Same dates, same copies.
    await db.socialAccount.update({ where: { id: london.id }, data: { timezone: null } });
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 0, recurringDraftsMoved: 1 });
    copies = await copiesOf(src.id);
    expect(copies.map((c) => c.scheduledAt!.toISOString())).toEqual(["2026-10-26T09:00:00.000Z", "2026-11-02T08:00:00.000Z"]);
    expect(await db.notification.count({ where: { workspaceId: india.id, type: "recurring_post" } })).toBe(1);
  });

  it("keeps its copies when a zone change moves the series' dates by a day: never a second copy at the same moment", async () => {
    const now = new Date("2026-11-24T00:00:00Z");
    // Mondays at 8:00 pm London, which is Tuesday 1:30 am in India, for an account that follows this India workspace.
    const india = await workspace(tz);
    const acc = await account(india.id, null);
    const src = await weeklyPost(india.id, acc.id, "2026-11-23T20:00:00Z");
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 2 });
    const [first, second] = await copiesOf(src.id);
    expect([first!, second!].map((c) => c.recurrenceOccurrence!.toISOString())).toEqual(["2026-12-01T12:00:00.000Z", "2026-12-08T12:00:00.000Z"]);
    // A minute after they were made, someone clears the first copy's time (decide later) and edits the second.
    await db.contentItem.update({ where: { id: first!.id }, data: { scheduledAt: null, updatedAt: new Date(first!.createdAt.getTime() + 60_000) } });
    await db.contentItem.update({ where: { id: second!.id }, data: { caption: "This week's own words", updatedAt: new Date(second!.createdAt.getTime() + 60_000) } });
    const get = (id: string) => db.contentItem.findUniqueOrThrow({ where: { id } });
    const keyOf = async (id: string) => (await get(id)).recurrenceOccurrence!.toISOString();

    // The account gets London's zone: the same moments now fall on Mondays. Same copies, now keyed by their London dates.
    await db.socialAccount.update({ where: { id: acc.id }, data: { timezone: "Europe/London" } });
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 0, recurringDraftsMoved: 0 });
    expect(await db.contentItem.count({ where: { recurrenceSourceId: src.id } })).toBe(2);
    expect((await get(first!.id)).scheduledAt).toBeNull();
    expect(await keyOf(first!.id)).toBe("2026-11-30T12:00:00.000Z");
    expect((await get(second!.id)).scheduledAt!.toISOString()).toBe("2026-12-07T20:00:00.000Z");
    expect(await keyOf(second!.id)).toBe("2026-12-07T12:00:00.000Z");
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 0, recurringDraftsMoved: 0 });

    // Back to following the workspace: back to India dates, still the same two copies and notifications.
    await db.socialAccount.update({ where: { id: acc.id }, data: { timezone: null } });
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 0, recurringDraftsMoved: 0 });
    expect(await db.contentItem.count({ where: { recurrenceSourceId: src.id } })).toBe(2);
    expect([await keyOf(first!.id), await keyOf(second!.id)]).toEqual(["2026-12-01T12:00:00.000Z", "2026-12-08T12:00:00.000Z"]);
    expect((await get(second!.id)).caption).toBe("This week's own words");
    expect(await db.notification.count({ where: { workspaceId: india.id, type: "recurring_post" } })).toBe(2);
  });

  it("keeps its copies when the new zone also moves them an hour across midnight (clock changes on different dates)", async () => {
    // Mondays at 7:00 pm London, set in winter (19:00 UTC, Tuesday 0:30 am in India), for a London account in an India workspace.
    const now = new Date("2027-03-23T00:00:00Z");
    const india = await workspace(tz);
    const london = await account(india.id, "Europe/London");
    const src = await weeklyPost(india.id, london.id, "2027-03-22T19:00:00Z");
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 2 });
    // After 28 Mar, 7:00 pm London is 18:00 UTC: Monday 11:30 pm in India.
    expect((await copiesOf(src.id)).map((c) => c.scheduledAt!.toISOString())).toEqual(["2027-03-29T18:00:00.000Z", "2027-04-05T18:00:00.000Z"]);

    // The account follows the workspace again: Tuesdays at 0:30 am India time (19:00 UTC). The copies move an hour, across midnight.
    await db.socialAccount.update({ where: { id: london.id }, data: { timezone: null } });
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 0, recurringDraftsMoved: 2 });
    expect((await copiesOf(src.id)).map((c) => [c.scheduledAt!.toISOString(), c.recurrenceOccurrence!.toISOString()])).toEqual([
      ["2027-03-29T19:00:00.000Z", "2027-03-30T12:00:00.000Z"],
      ["2027-04-05T19:00:00.000Z", "2027-04-06T12:00:00.000Z"],
    ]);
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 0, recurringDraftsMoved: 0 });
  });

  it("keeps its copies between zones two dates apart (Kiritimati and Pago Pago)", async () => {
    // Tuesdays at 0:30 am in Kiritimati (UTC+14) is Sundays at 11:30 pm in Pago Pago (UTC-11): the same moment, two dates earlier.
    const now = new Date("2026-11-24T00:00:00Z");
    const ws = await workspace("Pacific/Kiritimati");
    const acc = await account(ws.id, null);
    const src = await weeklyPost(ws.id, acc.id, "2026-11-23T10:30:00Z");
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 2 });
    await db.socialAccount.update({ where: { id: acc.id }, data: { timezone: "Pacific/Pago_Pago" } });
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 0, recurringDraftsMoved: 0 });
    expect((await copiesOf(src.id)).map((c) => [c.scheduledAt!.toISOString(), c.recurrenceOccurrence!.toISOString()])).toEqual([
      ["2026-11-30T10:30:00.000Z", "2026-11-29T12:00:00.000Z"],
      ["2026-12-07T10:30:00.000Z", "2026-12-06T12:00:00.000Z"],
    ]);
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 0, recurringDraftsMoved: 0 });
    // And back to the workspace's zone: the same copies, keyed by their Kiritimati dates again.
    await db.socialAccount.update({ where: { id: acc.id }, data: { timezone: null } });
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 0, recurringDraftsMoved: 0 });
    expect((await copiesOf(src.id)).map((c) => c.recurrenceOccurrence!.toISOString())).toEqual(["2026-12-01T12:00:00.000Z", "2026-12-08T12:00:00.000Z"]);
  });

  it("moves untouched copies across a day when the new zone also changes the time (London's clocks go forward)", async () => {
    const now = new Date("2027-03-23T00:00:00Z");
    // Mondays at 8:00 pm London (Tuesday 1:30 am in India) while London is on GMT; the account follows the workspace.
    const india = await workspace(tz);
    const acc = await account(india.id, null);
    const src = await weeklyPost(india.id, acc.id, "2027-03-22T20:00:00Z");
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 2 });
    // India copies: Tuesdays at 1:30 am India time.
    expect((await copiesOf(src.id)).map((c) => c.scheduledAt!.toISOString())).toEqual(["2027-03-29T20:00:00.000Z", "2027-04-05T20:00:00.000Z"]);

    // In London's zone the series is Mondays at 8:00 pm London, which is 19:00 UTC after 28 Mar: the copies move an hour.
    await db.socialAccount.update({ where: { id: acc.id }, data: { timezone: "Europe/London" } });
    expect(await runRecurringPosts(now, { sourceId: src.id })).toMatchObject({ recurringDraftsCreated: 0, recurringDraftsMoved: 2 });
    expect((await copiesOf(src.id)).map((c) => [c.scheduledAt!.toISOString(), c.recurrenceOccurrence!.toISOString()])).toEqual([
      ["2027-03-29T19:00:00.000Z", "2027-03-29T12:00:00.000Z"],
      ["2027-04-05T19:00:00.000Z", "2027-04-05T12:00:00.000Z"],
    ]);
  });

  it("keeps making copies for other posts when one post can't be worked out", async () => {
    // Before this series' dates, so other tests' posts have nothing due in this window.
    const now = new Date("2026-01-05T00:00:00Z");
    const ws = await workspace(tz);
    const broken = await account(ws.id, "Not/AZone"); // stored before zones were checked
    const bad = await weeklyPost(ws.id, broken.id, "2026-01-04T04:30:00Z");
    const good = await weeklyPost(ws.id, null, "2026-01-04T04:30:00Z");
    try {
      expect(await runRecurringPosts(now)).toMatchObject({ recurringPostsFailed: 1 });
      expect(await db.contentItem.count({ where: { recurrenceSourceId: bad.id } })).toBe(0);
      expect((await copiesOf(good.id)).map((c) => c.scheduledAt!.toISOString())).toEqual(["2026-01-11T04:30:00.000Z", "2026-01-18T04:30:00.000Z"]);
    } finally {
      await db.contentItem.update({ where: { id: bad.id }, data: { recurrence: null } });
    }
  });
});

describe("the end date (Studio's Repeat card)", () => {
  async function actAsOwner(workspaceId: string) {
    const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
    viewer.ctx = { user: { id: ownerId }, workspace: ws, role: "owner", memberships: [], can: () => true };
  }

  it("is a date: stored at 12:00 UTC, shown as picked, and copies run to the end of that day in the post's zone", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-18T00:00:00Z"));
    // An Auckland workspace: Fridays at 10 am, until 31 Dec. 12:00 UTC on 31 Dec is already 1 Jan there.
    const ws = await workspace("Pacific/Auckland");
    const post = await db.contentItem.create({
      data: { workspaceId: ws.id, createdById: ownerId, title: "Friday special", caption: "Pies", status: "scheduled", scheduledAt: new Date("2026-12-17T21:00:00Z") },
    });
    await actAsOwner(ws.id);

    const res = await setRecurrence({ id: post.id, recurrence: "weekly", until: "2026-12-31" });
    expect(res).toMatchObject({ ok: true, data: { created: 1 } });
    const saved = await db.contentItem.findUniqueOrThrow({ where: { id: post.id } });
    expect(saved.recurrenceUntil!.toISOString()).toBe("2026-12-31T12:00:00.000Z");
    // 25 Dec only: Friday 1 Jan is after the end date in Auckland.
    expect((await copiesOf(post.id)).map((c) => c.scheduledAt!.toISOString())).toEqual(["2026-12-24T21:00:00.000Z"]);
    const note = await db.contentActivity.findFirstOrThrow({ where: { contentItemId: post.id, action: "recurrence" } });
    expect(plain(note.note)).toBe("Repeats every Friday at 10:00 am Auckland time until 31 Dec 2026");

    const studio = await loadStudioItem(viewer.ctx as Parameters<typeof loadStudioItem>[0], post.id);
    expect(studio?.recurrence.until).toBe("2026-12-31");
    expect(plain(studio?.recurrence.summary)).toBe("Repeats every Friday at 10:00 am Auckland time until 31 Dec 2026");
  });

  it("compares with the post's own date in its zone, and must be a real date", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-18T00:00:00Z"));
    // 31 Dec at 6 pm India time: the same day is a valid end date (the old check, against noon UTC, refused it).
    const ws = await workspace(tz);
    const post = await db.contentItem.create({
      data: { workspaceId: ws.id, createdById: ownerId, title: "New Year's Eve", caption: "Cake", status: "scheduled", scheduledAt: ist("2026-12-31T18:00:00") },
    });
    await actAsOwner(ws.id);

    expect(await setRecurrence({ id: post.id, recurrence: "weekly", until: "2026-12-31" })).toMatchObject({ ok: true });
    expect(await setRecurrence({ id: post.id, recurrence: "weekly", until: "2026-12-30" })).toEqual({ ok: false, error: "The end date can't be before the post's date." });
    for (const bad of ["2027-02-30", "2026-12-31T12:00:00", "31/12/2026"]) {
      const r = await setRecurrence({ id: post.id, recurrence: "weekly", until: bad });
      expect(r.ok, bad).toBe(false);
      expect(!r.ok && r.fieldErrors?.until?.[0], bad).toBe("Pick an end date");
    }
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: post.id } })).recurrenceUntil!.toISOString()).toBe("2026-12-31T12:00:00.000Z");

    // Stopping the repeat clears the end date.
    expect(await setRecurrence({ id: post.id, recurrence: null, until: "2027-01-31" })).toMatchObject({ ok: true });
    expect(await db.contentItem.findUniqueOrThrow({ where: { id: post.id } })).toMatchObject({ recurrence: null, recurrenceUntil: null });
  });
});
