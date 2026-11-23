import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Where time zones come from: the workspace's zone (onboarding, Settings) is stored only under a real,
 * canonical name; an account's own zone is optional (null follows the workspace) and set only on the
 * Accounts page, never copied when an account connects; changing either zone keeps every scheduled
 * post's moment; and the export says which zone each account's posts use.
 */

// Actions and route handlers run as `viewer.ctx`. revalidatePath needs a Next.js request, so it does nothing here.
const viewer = vi.hoisted(() => ({
  ctx: null as unknown,
  oauthCookie: "",
  profiles: [] as { platformAccountId: string; username: string; displayName: string; accountType: string }[],
}));
vi.mock("next/cache", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/cache")>()), revalidatePath: () => undefined }));
vi.mock("@/lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace")>()),
  authorize: async () => viewer.ctx,
  getWorkspaceContext: async () => viewer.ctx,
}));
vi.mock("next/headers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/headers")>()),
  cookies: async () => ({
    get: (name: string) => (name === "rf_oauth" && viewer.oauthCookie ? { name, value: viewer.oauthCookie } : undefined),
    delete: () => undefined,
    set: () => undefined,
  }),
}));
// The platform's side of the sign-in: the code exchange and the profile lookup.
vi.mock("@/lib/integrations/oauth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/oauth")>()),
  exchangeCode: async () => ({ accessToken: "access-token", scopes: ["openid", "w_member_social"] }),
  fetchProfile: async () => viewer.profiles,
}));

import { db } from "@/lib/db";
import { postZone, utcToZonedWallTime } from "@/lib/time";
import { workspaceSchema } from "@/lib/validation";
import { createWorkspace } from "@/lib/workspace-setup";
import { updateWorkspace } from "@/app/app/settings/actions";
import { updateAccountTimezone } from "@/app/app/accounts/actions";
import { GET as oauthCallback } from "@/app/api/oauth/[platform]/callback/route";
import { GET as exportWorkspace } from "@/app/app/settings/export/route";

let ownerId: string;
let made = 0;

beforeAll(async () => {
  ownerId = (await db.user.create({ data: { email: `zones${Date.now()}@zones.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } })).id;
});

afterEach(() => {
  vi.useRealTimers();
});

/** A workspace on a trial (so it may connect accounts), owned by the test user. */
async function workspace(timezone: string) {
  const ws = await db.workspace.create({ data: { name: `Zones ${++made}`, ownerUserId: ownerId, timezone } });
  await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: ownerId, role: "owner" } });
  await db.subscription.create({ data: { workspaceId: ws.id, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
  return ws;
}

/** Acts as the workspace's owner, with the workspace as it is stored now. */
async function actAsOwner(workspaceId: string) {
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
  viewer.ctx = { user: { id: ownerId }, workspace: ws, role: "owner", memberships: [], can: () => true };
}

function account(workspaceId: string, timezone: string | null, platform = "linkedin") {
  made++;
  return db.socialAccount.create({ data: { workspaceId, platform, platformAccountId: `acct-${Date.now()}-${made}`, username: `u${made}`, displayName: `Account ${made}`, timezone } });
}

function scheduledPost(workspaceId: string, socialAccountId: string, scheduledAt: string) {
  return db.contentItem.create({ data: { workspaceId, createdById: ownerId, socialAccountId, title: "Post", caption: "Hello", status: "scheduled", scheduledAt: new Date(scheduledAt) } });
}

const zoneOf = async (accountId: string) => {
  const a = await db.socialAccount.findUniqueOrThrow({ where: { id: accountId }, include: { workspace: { select: { timezone: true } } } });
  return { own: a.timezone, post: postZone(a, a.workspace.timezone) };
};

describe("the workspace's zone as people enter it", () => {
  const base = { name: "Bloom Bakes", category: "Bakery" };

  it("is stored under its canonical name, and abbreviations and offsets are refused", () => {
    // Chrome reports India's zone under its old name; spaces from a phone keyboard are trimmed.
    expect(workspaceSchema.parse({ ...base, timezone: "Asia/Calcutta" }).timezone).toBe("Asia/Kolkata");
    expect(workspaceSchema.parse({ ...base, timezone: " europe/london " }).timezone).toBe("Europe/London");
    expect(workspaceSchema.parse(base).timezone).toBe("Asia/Kolkata");
    // EST and GMT+5:30 ignore daylight saving, BST means Bangladesh to Intl, and the others aren't zone names.
    for (const bad of ["EST", "BST", "IST", "GMT+5:30", "+05:30", "India", "Kolkata", "Asia/Mumbai", "Asia/Kolkata\u0000"]) {
      const r = workspaceSchema.safeParse({ ...base, timezone: bad });
      expect(r.success, bad).toBe(false);
      if (!r.success) expect(r.error.flatten().fieldErrors.timezone?.[0]).toMatch(/Choose a time zone from the list/);
    }
  });

  it("creates a workspace only under a zone Intl can read", async () => {
    const ws = await createWorkspace(ownerId, { name: "Chennai Bakes", category: "Bakery", website: "", timezone: "Asia/Calcutta" });
    expect(ws.timezone).toBe("Asia/Kolkata");
    await expect(createWorkspace(ownerId, { name: "Bad Zone", category: "Bakery", website: "", timezone: "GMT+5:30" })).rejects.toThrow(/time zone/);
    expect(await db.workspace.count({ where: { name: "Bad Zone" } })).toBe(0);
  });
});

describe("changing the workspace's zone in Settings", () => {
  it("keeps every scheduled post's moment; accounts without a zone follow the new one, accounts with their own keep it", async () => {
    // An India workspace with a following account and a London account.
    const ws = await workspace("Asia/Kolkata");
    const follows = await account(ws.id, null);
    const london = await account(ws.id, "Europe/London");
    const indiaPost = await scheduledPost(ws.id, follows.id, "2026-12-01T04:30:00Z"); // 10:00 IST
    const londonPost = await scheduledPost(ws.id, london.id, "2026-12-01T10:00:00Z"); // 10:00 GMT
    await actAsOwner(ws.id);

    const res = await updateWorkspace({ name: "Zones moved", timezone: "Europe/London" });
    expect(res).toMatchObject({ ok: true });
    expect(res.ok && res.message).toMatch(/same moment/);
    expect((await db.workspace.findUniqueOrThrow({ where: { id: ws.id } })).timezone).toBe("Europe/London");

    // Both posts still go out at the same instant; the India post now reads 4:30 am on the workspace's (London) clock.
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: indiaPost.id } })).scheduledAt?.toISOString()).toBe("2026-12-01T04:30:00.000Z");
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: londonPost.id } })).scheduledAt?.toISOString()).toBe("2026-12-01T10:00:00.000Z");
    expect(utcToZonedWallTime(new Date("2026-12-01T04:30:00Z"), "Europe/London")).toBe("2026-12-01T04:30");
    expect(await zoneOf(follows.id)).toEqual({ own: null, post: "Europe/London" });
    expect(await zoneOf(london.id)).toEqual({ own: "Europe/London", post: "Europe/London" });

    const log = await db.auditLog.findFirstOrThrow({ where: { workspaceId: ws.id, action: "workspace.updated" } });
    expect(JSON.parse(log.metadata)).toMatchObject({ timezone: "Europe/London", previousTimezone: "Asia/Kolkata" });
  });

  it("works the other way round: a London workspace with an India account moves to India under the current name", async () => {
    const ws = await workspace("Europe/London");
    const india = await account(ws.id, "Asia/Kolkata");
    const follows = await account(ws.id, null);
    await actAsOwner(ws.id);

    const res = await updateWorkspace({ name: "Zones to India", timezone: "Asia/Calcutta" });
    expect(res.ok).toBe(true);
    expect((await db.workspace.findUniqueOrThrow({ where: { id: ws.id } })).timezone).toBe("Asia/Kolkata");
    expect(await zoneOf(india.id)).toEqual({ own: "Asia/Kolkata", post: "Asia/Kolkata" });
    expect(await zoneOf(follows.id)).toEqual({ own: null, post: "Asia/Kolkata" });
  });

  it("refuses an abbreviation and leaves the zone as it was", async () => {
    const ws = await workspace("America/New_York");
    await actAsOwner(ws.id);
    const res = await updateWorkspace({ name: "Zones NY", timezone: "EST" });
    expect(res.ok).toBe(false);
    expect(!res.ok && res.fieldErrors?.timezone?.[0]).toMatch(/Choose a time zone from the list/);
    expect((await db.workspace.findUniqueOrThrow({ where: { id: ws.id } })).timezone).toBe("America/New_York");
  });
});

describe("an account's own zone on the Accounts page", () => {
  it("sets a canonical zone or follows the workspace again, records each change and keeps scheduled posts' moments", async () => {
    const ws = await workspace("Asia/Kolkata");
    const a = await account(ws.id, null);
    const post = await scheduledPost(ws.id, a.id, "2026-10-24T09:00:00Z"); // Sat 24 Oct, 2:30 pm IST, 10:00 am BST
    await actAsOwner(ws.id);

    const set = await updateAccountTimezone({ id: a.id, timezone: " europe/london " });
    expect(set).toMatchObject({ ok: true });
    expect(set.ok && set.message).toMatch(/Europe\/London/);
    expect(await zoneOf(a.id)).toEqual({ own: "Europe/London", post: "Europe/London" });
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: post.id } })).scheduledAt?.toISOString()).toBe("2026-10-24T09:00:00.000Z");

    const back = await updateAccountTimezone({ id: a.id, timezone: null });
    expect(back.ok && back.message).toMatch(/follows the workspace's time zone \(Asia\/Kolkata\)/);
    expect(await zoneOf(a.id)).toEqual({ own: null, post: "Asia/Kolkata" });

    const logs = await db.auditLog.findMany({ where: { workspaceId: ws.id, action: "social_account.timezone_changed" }, orderBy: { createdAt: "asc" } });
    expect(logs.map((l) => ({ resourceId: l.resourceId, ...JSON.parse(l.metadata) }))).toEqual([
      { resourceId: a.id, from: null, to: "Europe/London", workspaceTimezone: "Asia/Kolkata" },
      { resourceId: a.id, from: "Europe/London", to: null, workspaceTimezone: "Asia/Kolkata" },
    ]);
    // Saving the same choice again changes nothing and records nothing.
    expect((await updateAccountTimezone({ id: a.id, timezone: null })).ok).toBe(true);
    expect(await db.auditLog.count({ where: { workspaceId: ws.id, action: "social_account.timezone_changed" } })).toBe(2);
  });

  it("refuses abbreviations and offsets, and accounts in other workspaces", async () => {
    const ws = await workspace("Europe/London");
    const a = await account(ws.id, null);
    const elsewhere = await account((await workspace("Asia/Kolkata")).id, null);
    await actAsOwner(ws.id);

    for (const bad of ["BST", "GMT+1", "London"]) {
      const res = await updateAccountTimezone({ id: a.id, timezone: bad });
      expect(res.ok, bad).toBe(false);
      expect(!res.ok && res.fieldErrors?.timezone?.[0]).toMatch(/Choose a time zone from the list/);
    }
    expect(await zoneOf(a.id)).toEqual({ own: null, post: "Europe/London" });
    expect(await updateAccountTimezone({ id: elsewhere.id, timezone: "Asia/Kolkata" })).toEqual({ ok: false, error: "Account not found." });
    expect(await zoneOf(elsewhere.id)).toEqual({ own: null, post: "Asia/Kolkata" });
  });

  it("keeps a zone picked explicitly, even one equal to the workspace's, when the workspace's zone changes later", async () => {
    // An India workspace: one account picks India explicitly (the workspace's zone too), another follows the workspace.
    const ws = await workspace("Asia/Kolkata");
    const picked = await account(ws.id, null);
    const follows = await account(ws.id, null);
    await actAsOwner(ws.id);
    expect((await updateAccountTimezone({ id: picked.id, timezone: "Asia/Calcutta" })).ok).toBe(true);
    expect(await zoneOf(picked.id)).toEqual({ own: "Asia/Kolkata", post: "Asia/Kolkata" });

    // The workspace moves to London: the account that picked India stays on it, the other follows the workspace.
    expect((await updateWorkspace({ name: "Zones to London", timezone: "Europe/London" })).ok).toBe(true);
    expect(await zoneOf(picked.id)).toEqual({ own: "Asia/Kolkata", post: "Asia/Kolkata" });
    expect(await zoneOf(follows.id)).toEqual({ own: null, post: "Europe/London" });
  });
});

describe("connecting an account", () => {
  const connect = async (workspaceId: string, profile: (typeof viewer.profiles)[number]) => {
    await actAsOwner(workspaceId);
    viewer.oauthCookie = JSON.stringify({ state: "state-1", platform: "linkedin", workspaceId });
    viewer.profiles = [profile];
    const res = await oauthCallback(new Request("http://localhost:3000/api/oauth/linkedin/callback?state=state-1&code=code-1"), { params: Promise.resolve({ platform: "linkedin" }) });
    expect(res.headers.get("location")).toContain("connected=1");
    return db.socialAccount.findFirstOrThrow({ where: { workspaceId, platformAccountId: profile.platformAccountId } });
  };

  it("gives a new account no zone of its own, so it follows the workspace's zone, including after it changes", async () => {
    const ws = await workspace("Asia/Kolkata");
    const a = await connect(ws.id, { platformAccountId: `li-new-${Date.now()}`, username: "bloom", displayName: "Bloom Bakes", accountType: "member" });
    expect(await zoneOf(a.id)).toEqual({ own: null, post: "Asia/Kolkata" });
    await db.workspace.update({ where: { id: ws.id }, data: { timezone: "Europe/London" } });
    expect(await zoneOf(a.id)).toEqual({ own: null, post: "Europe/London" });
  });

  it("keeps a zone someone set on the account when it reconnects", async () => {
    const ws = await workspace("Asia/Kolkata");
    const existing = await account(ws.id, "Europe/London");
    const a = await connect(ws.id, { platformAccountId: existing.platformAccountId, username: existing.username, displayName: existing.displayName, accountType: "member" });
    expect(a.id).toBe(existing.id);
    expect(await zoneOf(a.id)).toEqual({ own: "Europe/London", post: "Europe/London" });
  });
});

describe("the workspace export", () => {
  async function exportAt(workspaceId: string, instant: string) {
    await actAsOwner(workspaceId);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(instant));
    const res = await exportWorkspace();
    vi.useRealTimers();
    const file = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1];
    return { file, body: JSON.parse(await res.text()) as { exportedAt: string; socialAccounts: { id: string; timezone: string; timezoneFrom: string }[] } };
  }

  it("names each account's zone and where it comes from, in both directions", async () => {
    const india = await workspace("Asia/Kolkata");
    const [follows, london] = [await account(india.id, null), await account(india.id, "Europe/London")];
    const { body } = await exportAt(india.id, "2026-11-23T10:00:00Z");
    const zones = (b: typeof body) => Object.fromEntries(b.socialAccounts.map((a) => [a.id, [a.timezone, a.timezoneFrom]]));
    expect(zones(body)).toEqual({ [follows.id]: ["Asia/Kolkata", "workspace"], [london.id]: ["Europe/London", "account"] });

    const uk = await workspace("Europe/London");
    const [ukFollows, ukIndia] = [await account(uk.id, null), await account(uk.id, "Asia/Kolkata")];
    expect(zones((await exportAt(uk.id, "2026-11-23T10:00:00Z")).body)).toEqual({ [ukFollows.id]: ["Europe/London", "workspace"], [ukIndia.id]: ["Asia/Kolkata", "account"] });
  });

  it("dates the file on the workspace's calendar, across daylight-saving changes too", async () => {
    // 01:30 on 24 Nov in India is still 23 Nov in UTC.
    const india = await workspace("Asia/Kolkata");
    const late = await exportAt(india.id, "2026-11-23T20:00:00Z");
    expect(late.file).toBe("workspace-export-2026-11-24.json");
    expect(late.body.exportedAt).toBe("2026-11-23T20:00:00.000Z");

    // London: 00:30 BST on Sun 25 Oct 2026 (23:30 UTC on the 24th), then 23:30 GMT that evening, after the clocks
    // go back. In March 2027, 23:30 UTC is still 27 Mar before the clocks go forward, and 00:30 on the 29th after.
    const uk = await workspace("Europe/London");
    expect((await exportAt(uk.id, "2026-10-24T23:30:00Z")).file).toBe("workspace-export-2026-10-25.json");
    expect((await exportAt(uk.id, "2026-10-25T23:30:00Z")).file).toBe("workspace-export-2026-10-25.json");
    expect((await exportAt(uk.id, "2027-03-27T23:30:00Z")).file).toBe("workspace-export-2027-03-27.json");
    expect((await exportAt(uk.id, "2027-03-28T23:30:00Z")).file).toBe("workspace-export-2027-03-29.json");

    // New York: 00:30 EDT on Sun 1 Nov 2026, then 23:30 EST that night (both 04:30 UTC); 00:30 EDT on 15 Mar 2027.
    const ny = await workspace("America/New_York");
    expect((await exportAt(ny.id, "2026-11-01T04:30:00Z")).file).toBe("workspace-export-2026-11-01.json");
    expect((await exportAt(ny.id, "2026-11-02T04:30:00Z")).file).toBe("workspace-export-2026-11-01.json");
    expect((await exportAt(ny.id, "2027-03-14T04:30:00Z")).file).toBe("workspace-export-2027-03-13.json");
    expect((await exportAt(ny.id, "2027-03-15T04:30:00Z")).file).toBe("workspace-export-2027-03-15.json");
  });
});
