import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Connecting Facebook Pages the person can't post to: the real sign-in return (the OAuth callback), code
 * exchange, Page list and database, with only Facebook replaced (tests/helpers/fake-facebook.ts). A Page
 * without the "Create content" task isn't connected, and one that's already connected keeps the access
 * it had.
 */
const viewer = vi.hoisted(() => ({ ctx: null as unknown, oauthCookie: "" }));
vi.mock("@/lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace")>()),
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

import { db } from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { fetchProfile } from "@/lib/integrations/oauth";
import { fbPageCanPost, parsePages } from "@/lib/integrations/facebook-parse";
import { GET as oauthCallback } from "@/app/api/oauth/[platform]/callback/route";
import { FakeFacebook } from "./helpers/fake-facebook";

const ANALYST = ["ANALYZE", "ADVERTISE"];
const FULL = ["ADVERTISE", "ANALYZE", "CREATE_CONTENT", "MESSAGING", "MODERATE", "MANAGE"];

let ownerId: string;
let made = 0;
let fake: FakeFacebook;

beforeAll(async () => {
  ownerId = (await db.user.create({ data: { email: `fbconnect${Date.now()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } })).id;
});
beforeEach(() => {
  fake = new FakeFacebook().install();
});
afterEach(() => vi.unstubAllGlobals());

/** A workspace on a trial (so it may connect accounts), with its owner signed in. */
async function workspace() {
  const ws = await db.workspace.create({ data: { name: `FB Connect ${++made}`, ownerUserId: ownerId } });
  await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: ownerId, role: "owner" } });
  await db.subscription.create({ data: { workspaceId: ws.id, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
  viewer.ctx = { user: { id: ownerId }, workspace: ws, role: "owner", memberships: [], can: () => true };
  return ws;
}

/** Comes back from Facebook's sign-in, and returns what the Accounts page is told. */
async function signInReturns(workspaceId: string) {
  viewer.oauthCookie = JSON.stringify({ state: "state-1", platform: "facebook", workspaceId });
  const res = await oauthCallback(new Request("http://localhost:3000/api/oauth/facebook/callback?state=state-1&code=the-code"), { params: Promise.resolve({ platform: "facebook" }) });
  const to = new URL(res.headers.get("location")!);
  expect(to.pathname).toBe("/app/accounts");
  return Object.fromEntries(to.searchParams);
}

const pagesOf = (workspaceId: string) => db.socialAccount.findMany({ where: { workspaceId, platform: "facebook" }, orderBy: { platformAccountId: "asc" } });

describe("which Pages a person can post to", () => {
  it("needs the Create content task, and doesn't turn a Page away when Facebook leaves the tasks out", () => {
    const [full, analyst, none, unknown] = parsePages({ data: [{ id: "1", tasks: FULL }, { id: "2", tasks: ANALYST }, { id: "3", tasks: [] }, { id: "4" }] });
    expect(fbPageCanPost(full!)).toBe(true);
    expect(fbPageCanPost(analyst!)).toBe(false);
    expect(fbPageCanPost(none!)).toBe(false);
    expect(unknown!.tasks).toBeNull();
    expect(fbPageCanPost(unknown!)).toBe(true);
    expect(fbPageCanPost({ tasks: ["CREATE_CONTENT"] })).toBe(true);
  });

  it("marks the Pages the person can't post to when listing them", async () => {
    fake.otherPages = [{ id: "2000", name: "Analyst Only", tasks: ANALYST }, { id: "3000", name: "Old Reply", tasks: null }];
    const pages = await fetchProfile("facebook", fake.userToken);
    expect(pages.map((p) => [p.platformAccountId, p.cannotPublish ?? false])).toEqual([[fake.pageId, false], ["2000", true], ["3000", false]]);
  });
});

describe("connecting Facebook Pages the person can't post to", () => {
  it("connects only the Pages they can post to, and reports the others as a count", async () => {
    const ws = await workspace();
    fake.otherPages = [{ id: "2000", name: "Analyst Only", tasks: ANALYST }, { id: "3000", name: "Old Reply", tasks: null }];

    const told = await signInReturns(ws.id);
    expect(told).toEqual({ connected: "2", no_post: "1" });
    // No Page name or ID is put in the address.
    expect(JSON.stringify(told)).not.toMatch(/Analyst|2000/);

    const pages = await pagesOf(ws.id);
    expect(pages.map((p) => [p.platformAccountId, p.connectionStatus])).toEqual([[fake.pageId, "connected"], ["3000", "connected"]]);
    // Only the connected Pages get a first sync.
    const syncs = await db.job.findMany({ where: { workspaceId: ws.id, type: "sync_account" } });
    expect(syncs).toHaveLength(2);
  });

  it("connects nothing, and says so, when the person can't post to any Page they shared", async () => {
    const ws = await workspace();
    fake.pageTasks = ["MODERATE", "MESSAGING"];

    expect(await signInReturns(ws.id)).toEqual({ connected: "0", no_post: "1" });
    expect(await pagesOf(ws.id)).toEqual([]);
    expect(await db.job.count({ where: { workspaceId: ws.id, type: "sync_account" } })).toBe(0);
  });

  it("doesn't count a Page they can't post to against the plan's account limit", async () => {
    const ws = await workspace();
    await db.subscription.update({ where: { workspaceId: ws.id }, data: { planId: "starter" } });
    const { getEntitlements } = await import("@/lib/billing/entitlements");
    const limit = (await getEntitlements(ws.id)).plan.limits.accounts;
    // Fill every place but one with other accounts; the Page they can't post to is listed first.
    for (let i = 0; i < limit - 1; i++) {
      await db.socialAccount.create({ data: { workspaceId: ws.id, platform: "linkedin", platformAccountId: `li-${i}`, username: `u${i}`, displayName: `LinkedIn ${i}` } });
    }
    fake.pageTasks = ANALYST;
    fake.otherPages = [{ id: "2000", name: "Can Post", tasks: FULL }];

    expect(await signInReturns(ws.id)).toEqual({ connected: "1", no_post: "1" });
    expect((await pagesOf(ws.id)).map((p) => p.platformAccountId)).toEqual(["2000"]);
  });

  it("leaves a connected Page as it was when someone who can't post to it reconnects, with a note on the Page", async () => {
    const ws = await workspace();
    // A colleague with full control connected the Page; its sync stored the Page's own token.
    const before = await db.socialAccount.create({
      data: {
        workspaceId: ws.id, platform: "facebook", platformAccountId: fake.pageId, username: fake.pageName, displayName: fake.pageName, accountType: "page",
        connectionStatus: "connected", grantedScopes: JSON.stringify(fake.grantedScopes), encryptedAccessToken: encryptSecret(fake.pageToken), tokenExpiresAt: null,
      },
    });
    fake.pageTasks = ANALYST;
    fake.otherPages = [{ id: "2000", name: "Can Post", tasks: FULL }];

    expect(await signInReturns(ws.id)).toEqual({ connected: "1", kept: "1" });

    const after = await db.socialAccount.findUniqueOrThrow({ where: { id: before.id } });
    // The access that works isn't replaced by one that can't post.
    expect(decryptSecret(after.encryptedAccessToken!)).toBe(fake.pageToken);
    expect(after.connectionStatus).toBe("connected");
    expect(after.tokenExpiresAt).toBeNull();
    expect(after.lastError).toMatch(/Create content/);
    expect(after.lastError).toMatch(/earlier connection was kept/);
    // No sync is queued for it, and the refusal is in the audit log.
    expect(await db.job.count({ where: { workspaceId: ws.id, type: "sync_account", payload: { contains: before.id } } })).toBe(0);
    expect(await db.auditLog.count({ where: { workspaceId: ws.id, action: "social_account.reconnect_refused", resourceId: before.id } })).toBe(1);
    expect(await db.auditLog.count({ where: { workspaceId: ws.id, action: "social_account.connected", resourceId: before.id } })).toBe(0);
  });

  it("doesn't bring back a disconnected Page for someone who can't post to it", async () => {
    const ws = await workspace();
    const gone = await db.socialAccount.create({
      data: { workspaceId: ws.id, platform: "facebook", platformAccountId: fake.pageId, username: fake.pageName, displayName: fake.pageName, accountType: "page", connectionStatus: "disconnected" },
    });
    fake.pageTasks = [];

    expect(await signInReturns(ws.id)).toEqual({ connected: "0", no_post: "1" });
    const after = await db.socialAccount.findUniqueOrThrow({ where: { id: gone.id } });
    expect(after.connectionStatus).toBe("disconnected");
    expect(after.encryptedAccessToken).toBeNull();
    expect(after.lastError).toBeNull();
  });

  it("still reconnects a Page for someone who can post to it", async () => {
    const ws = await workspace();
    const before = await db.socialAccount.create({
      data: { workspaceId: ws.id, platform: "facebook", platformAccountId: fake.pageId, username: "Old name", displayName: "Old name", accountType: "page", connectionStatus: "expired", lastError: "Reconnect the Page." },
    });

    expect(await signInReturns(ws.id)).toEqual({ connected: "1" });
    const after = await db.socialAccount.findUniqueOrThrow({ where: { id: before.id } });
    expect(after).toMatchObject({ connectionStatus: "connected", displayName: fake.pageName, lastError: null });
    expect(decryptSecret(after.encryptedAccessToken!)).toBe(fake.userToken);
  });
});
