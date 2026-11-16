import { beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { platformAccessNote, revokeAccountAccess, revokeRequest } from "@/lib/integrations/revoke";
import { integrationStatus } from "@/lib/integrations/oauth";
import { disconnectAccount } from "@/app/app/accounts/actions";

// The disconnect action runs as the owner of `viewer`'s workspace. revalidatePath needs a Next.js request, so it does nothing here.
const viewer = vi.hoisted(() => ({ workspaceId: "", userId: "" }));
vi.mock("next/cache", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/cache")>()), revalidatePath: () => undefined }));
vi.mock("@/lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace")>()),
  authorize: async () => ({ user: { id: viewer.userId }, workspace: { id: viewer.workspaceId }, role: "owner", memberships: [], can: () => true }),
}));

let userId: string;
let workspaceId: string;
beforeAll(async () => {
  const u = await db.user.create({ data: { email: `revoke${Date.now()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
  userId = u.id;
  workspaceId = (await db.workspace.create({ data: { name: "Revoke Co", ownerUserId: u.id } })).id;
});

const workspace = async (name: string) => (await db.workspace.create({ data: { name, ownerUserId: userId } })).id;

let n = 0;
function account(platform: string, token: string | null, opts: { isDemo?: boolean; workspaceId?: string } = {}) {
  n++;
  return db.socialAccount.create({
    data: {
      workspaceId: opts.workspaceId ?? workspaceId,
      platform,
      platformAccountId: `acct-${Date.now()}-${n}`,
      username: `u${n}`,
      displayName: `Account ${n}`,
      isDemo: opts.isDemo ?? false,
      encryptedAccessToken: token === null ? null : encryptSecret(token),
    },
  });
}

const ok = () => vi.fn(async () => new Response("{}", { status: 200 }));

/** Disconnects an account as its workspace's owner, recording every network call the action makes. */
async function disconnect(id: string, ws: string) {
  Object.assign(viewer, { workspaceId: ws, userId });
  const net = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", net);
  try {
    const res = await disconnectAccount({ id });
    if (!res.ok) throw new Error(res.error);
    return { message: res.message ?? "", calls: net.mock.calls.map(([url, init]) => ({ url: String(url), method: init?.method, body: String(init?.body ?? "") })) };
  } finally {
    vi.unstubAllGlobals();
  }
}

describe("withdrawing access on disconnect", () => {
  it("builds LinkedIn's revoke request, and none for platforms whose revoke ends the whole grant", () => {
    const li = revokeRequest("linkedin", "tok")!;
    expect(li.url).toBe("https://www.linkedin.com/oauth/v2/revoke");
    expect(li.init.method).toBe("POST");
    expect(new URLSearchParams(String(li.init.body)).get("token")).toBe("tok");
    expect(new URLSearchParams(String(li.init.body)).has("client_secret")).toBe(true);
    for (const platform of ["instagram", "facebook", "youtube", "tiktok"]) expect(revokeRequest(platform, "tok")).toBeNull();
  });

  it("revokes a LinkedIn token at LinkedIn", async () => {
    const fetchImpl = ok();
    expect(await revokeAccountAccess(await account("linkedin", "solo-token"), fetchImpl as unknown as typeof fetch)).toBe("revoked");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("leaves Meta and Google access in place, since their revoke would end it for every sign-in and workspace", async () => {
    const fetchImpl = ok();
    for (const platform of ["instagram", "facebook", "youtube"]) {
      expect(await revokeAccountAccess(await account(platform, `${platform}-solo-token`), fetchImpl as unknown as typeof fetch)).toBe("manual");
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("keeps a LinkedIn token another account from the same sign-in still uses", async () => {
    // One LinkedIn sign-in saves the member and their Company Pages with the same token.
    const a = await account("linkedin", "shared-token");
    await account("linkedin", "shared-token");
    const fetchImpl = ok();
    expect(await revokeAccountAccess(a, fetchImpl as unknown as typeof fetch)).toBe("shared");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("skips demo and token-less accounts, and reports platform failures without throwing", async () => {
    const fetchImpl = ok();
    expect(await revokeAccountAccess(await account("instagram", "demo-token", { isDemo: true }), fetchImpl as unknown as typeof fetch)).toBe("skipped");
    expect(await revokeAccountAccess(await account("instagram", null), fetchImpl as unknown as typeof fetch)).toBe("skipped");
    expect(await revokeAccountAccess(await account("linkedin", "demo-li-token", { isDemo: true }), fetchImpl as unknown as typeof fetch)).toBe("skipped");
    expect(fetchImpl).not.toHaveBeenCalled();

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rejected = vi.fn(async () => new Response("{}", { status: 400 }));
    expect(await revokeAccountAccess(await account("linkedin", "t1"), rejected as unknown as typeof fetch)).toBe("failed");
    const down = vi.fn(async () => {
      throw new Error("network down");
    });
    expect(await revokeAccountAccess(await account("linkedin", "t2"), down as unknown as typeof fetch)).toBe("failed");
    warn.mockRestore();
  });

  it("tells the person where to remove RF Media on the platform when it doesn't do it itself", () => {
    expect(platformAccessNote("instagram", "manual")).toContain("Settings → Integrations → Connected apps in your business portfolio on business.facebook.com");
    expect(platformAccessNote("instagram", "manual")).toContain("Facebook's Settings → Business integrations");
    expect(platformAccessNote("facebook", "manual")).toContain("open Facebook's Settings → Business integrations");
    expect(platformAccessNote("youtube", "manual")).toContain("open myaccount.google.com/permissions");
    for (const platform of ["instagram", "facebook", "youtube"]) expect(platformAccessNote(platform, "manual")).toContain("in all workspaces");
    expect(platformAccessNote("linkedin", "shared")).toBe("Access stays granted for the other accounts from the same sign-in until they're disconnected too.");
    expect(platformAccessNote("linkedin", "failed")).toBe("LinkedIn didn't confirm removing access; you can also remove RF Media in LinkedIn's settings.");
    expect(platformAccessNote("linkedin", "revoked")).toBe("");
    expect(platformAccessNote("instagram", "skipped")).toBe("");
  });
});

describe("disconnecting an account", () => {
  it.each([
    ["facebook", "Facebook's Settings → Business integrations"],
    ["instagram", "Connected apps in your business portfolio on business.facebook.com"],
    ["youtube", "myaccount.google.com/permissions"],
  ])("%s: asks the platform for nothing, so the same login keeps working in other workspaces and sign-ins", async (platform, where) => {
    // The same person or business, connected from separate sign-ins: in another workspace, and again in this one.
    // Each holds its own token, but Meta's and Google's revoke would end all of them.
    const elsewhere = await account(platform, `${platform}-token-other-workspace`, { workspaceId: await workspace(`Client of ${platform}`) });
    const sameWorkspace = await account(platform, `${platform}-token-other-sign-in`);
    const gone = await account(platform, `${platform}-token-disconnected`);

    const { message, calls } = await disconnect(gone.id, workspaceId);
    expect(calls).toEqual([]);
    expect(message).toMatch(/^Account disconnected and tokens deleted\. To remove RF Media's access/);
    expect(message).toContain(where);
    expect(await db.socialAccount.findUniqueOrThrow({ where: { id: gone.id } })).toMatchObject({ connectionStatus: "disconnected", encryptedAccessToken: null });
    for (const kept of [elsewhere, sameWorkspace]) {
      const row = await db.socialAccount.findUniqueOrThrow({ where: { id: kept.id } });
      expect(row.connectionStatus).toBe("connected");
      expect(decryptSecret(row.encryptedAccessToken!)).toBe(decryptSecret(kept.encryptedAccessToken!));
    }
  });

  it("LinkedIn: keeps the sign-in's token while its Company Page uses it, and revokes it with the last account", async () => {
    const member = await account("linkedin", "li-sign-in-token");
    const page = await account("linkedin", "li-sign-in-token");

    const first = await disconnect(member.id, workspaceId);
    expect(first.calls).toEqual([]);
    expect(first.message).toBe("Account disconnected and tokens deleted. Access stays granted for the other accounts from the same sign-in until they're disconnected too.");

    const last = await disconnect(page.id, workspaceId);
    expect(last.calls).toHaveLength(1);
    expect(last.calls[0]).toMatchObject({ url: "https://www.linkedin.com/oauth/v2/revoke", method: "POST" });
    expect(new URLSearchParams(last.calls[0]!.body).get("token")).toBe("li-sign-in-token");
    expect(last.message).toBe("Account disconnected and tokens deleted.");
  });
});

describe("Facebook Page card", () => {
  it("can connect once the Meta app has the Pages configuration (FACEBOOK_CONFIG_ID)", () => {
    expect(integrationStatus("facebook")).toMatchObject({ oauthConfigured: true, reason: null });
    expect(integrationStatus("facebook").planned).toBeUndefined();
    expect(integrationStatus("instagram").oauthConfigured).toBe(true);
  });

  it("shows Not configured, with the reason, when the Meta app is only set up for Instagram", async () => {
    const { env } = await import("@/lib/env");
    const { FACEBOOK_CONFIG_ID: configId, FACEBOOK_LOGIN: login } = env;
    env.FACEBOOK_CONFIG_ID = undefined;
    try {
      const status = integrationStatus("facebook");
      expect(status).toMatchObject({ oauthConfigured: false, publishingVerified: false, reason: expect.stringMatching(/FACEBOOK_CONFIG_ID.*docs\/facebook-setup\.md/) });
      // Not "Planned": it can be set up in this environment.
      expect(status.planned).toBeUndefined();
      expect(integrationStatus("instagram").oauthConfigured).toBe(true);
      // Apps with the classic Facebook Login product opt in instead.
      env.FACEBOOK_LOGIN = "classic";
      expect(integrationStatus("facebook")).toMatchObject({ oauthConfigured: true, reason: null });
    } finally {
      env.FACEBOOK_CONFIG_ID = configId;
      env.FACEBOOK_LOGIN = login;
    }
  });
});
