import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { occurrences } from "@/lib/recurrence";
import { runRecurringPosts } from "@/lib/recurrence-run";

const tz = "Asia/Kolkata";
const ist = (wall: string) => new Date(`${wall}+05:30`);

describe("recurrence rules", () => {
  it("repeats weekly at the same local time, within the window", () => {
    const out = occurrences(ist("2026-11-05T09:00:00"), "weekly", { from: ist("2026-11-05T10:00:00"), to: ist("2026-11-25T00:00:00"), timeZone: tz });
    expect(out.map((d) => d.toISOString())).toEqual([ist("2026-11-12T09:00:00").toISOString(), ist("2026-11-19T09:00:00").toISOString()]);
  });

  it("keeps the local time across a daylight-saving change", () => {
    // New York: 9:00 EDT on 26 Oct, then 9:00 EST on 2 Nov (a different UTC hour).
    const out = occurrences(new Date("2026-10-26T13:00:00Z"), "weekly", { from: new Date("2026-10-27T00:00:00Z"), to: new Date("2026-11-03T00:00:00Z"), timeZone: "America/New_York" });
    expect(out.map((d) => d.toISOString())).toEqual(["2026-11-02T14:00:00.000Z"]);
  });

  it("moves the 31st to the last day of shorter months", () => {
    const out = occurrences(ist("2026-01-31T18:00:00"), "monthly", { from: ist("2026-01-31T19:00:00"), to: ist("2026-05-01T00:00:00"), timeZone: tz });
    expect(out.map((d) => d.toISOString().slice(0, 10))).toEqual(["2026-02-28", "2026-03-31", "2026-04-30"].map((d) => ist(`${d}T18:00:00`).toISOString().slice(0, 10)));
  });

  it("stops at the end date (inclusive)", () => {
    const out = occurrences(ist("2026-11-05T09:00:00"), "weekly", { from: ist("2026-11-05T10:00:00"), to: ist("2026-12-31T00:00:00"), until: ist("2026-11-19T00:00:00"), timeZone: tz });
    expect(out).toHaveLength(2);
  });

  it("never returns the original post's own date", () => {
    const base = ist("2026-11-05T09:00:00");
    expect(occurrences(base, "weekly", { from: new Date(base.getTime() - 86400_000), to: new Date(base.getTime() + 86400_000), timeZone: tz })).toEqual([]);
  });
});

describe("recurring post copies (database)", () => {
  let sourceId: string;
  let ownerId: string;
  const now = new Date();

  beforeAll(async () => {
    const stamp = Date.now();
    const owner = await db.user.create({ data: { email: `rec-${stamp}@recurring.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
    ownerId = owner.id;
    const ws = await db.workspace.create({ data: { name: "Recurring Bakery", ownerUserId: owner.id, timezone: tz } });
    await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: owner.id, role: "owner" } });
    const src = await db.contentItem.create({
      data: {
        workspaceId: ws.id,
        createdById: owner.id,
        title: "Sunday special",
        caption: "Fresh bread this Sunday",
        status: "scheduled",
        scheduledAt: new Date(now.getTime() + 86400_000),
        recurrence: "weekly",
      },
    });
    sourceId = src.id;
  });

  it("creates one draft copy per upcoming week, never scheduled, and only once", async () => {
    await runRecurringPosts(now);
    const copies = await db.contentItem.findMany({ where: { recurrenceSourceId: sourceId }, orderBy: { scheduledAt: "asc" } });
    // The original is 1 day out; the next weeks are 8 and 15 days out, and only 8 is within the 14-day horizon.
    expect(copies).toHaveLength(1);
    expect(copies.every((c) => c.status === "draft")).toBe(true);
    expect(copies[0]!.caption).toBe("Fresh bread this Sunday");
    expect(await db.notification.count({ where: { userId: ownerId, type: "recurring_post" } })).toBe(copies.length);

    await runRecurringPosts(now);
    expect(await db.contentItem.count({ where: { recurrenceSourceId: sourceId } })).toBe(copies.length);
  });
});
