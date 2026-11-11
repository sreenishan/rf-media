import { beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { encryptSecret } from "@/lib/crypto";
import { revokeAccountAccess, revokeRequest } from "@/lib/integrations/revoke";
import { integrationStatus } from "@/lib/integrations/oauth";

let workspaceId: string;
beforeAll(async () => {
  const u = await db.user.create({ data: { email: `revoke${Date.now()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
  workspaceId = (await db.workspace.create({ data: { name: "Revoke Co", ownerUserId: u.id } })).id;
});

let n = 0;
function account(platform: string, token: string | null, opts: { isDemo?: boolean } = {}) {
  n++;
  return db.socialAccount.create({
    data: {
      workspaceId,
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

describe("withdrawing access on disconnect", () => {
  it("builds each platform's revoke request", () => {
    const ig = revokeRequest("instagram", "tok")!;
    expect(ig.init.method).toBe("DELETE");
    expect(new URL(ig.url).pathname).toBe("/v27.0/me/permissions");
    expect(new URL(ig.url).searchParams.get("access_token")).toBe("tok");

    const yt = revokeRequest("youtube", "tok")!;
    expect(yt.url).toBe("https://oauth2.googleapis.com/revoke");
    expect(String(yt.init.body)).toBe("token=tok");

    const li = revokeRequest("linkedin", "tok")!;
    expect(li.url).toBe("https://www.linkedin.com/oauth/v2/revoke");
    expect(new URLSearchParams(String(li.init.body)).get("token")).toBe("tok");
    expect(new URLSearchParams(String(li.init.body)).has("client_secret")).toBe(true);
    expect(revokeRequest("x", "tok")).toBeNull();
  });

  it("revokes the token at the platform", async () => {
    const fetchImpl = ok();
    expect(await revokeAccountAccess(await account("instagram", "solo-token"), fetchImpl as unknown as typeof fetch)).toBe("revoked");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("keeps a token another account from the same sign-in still uses", async () => {
    const a = await account("instagram", "shared-token");
    await account("instagram", "shared-token");
    const fetchImpl = ok();
    expect(await revokeAccountAccess(a, fetchImpl as unknown as typeof fetch)).toBe("shared");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("skips demo and token-less accounts, and reports platform failures without throwing", async () => {
    const fetchImpl = ok();
    expect(await revokeAccountAccess(await account("instagram", "demo-token", { isDemo: true }), fetchImpl as unknown as typeof fetch)).toBe("skipped");
    expect(await revokeAccountAccess(await account("instagram", null), fetchImpl as unknown as typeof fetch)).toBe("skipped");
    expect(fetchImpl).not.toHaveBeenCalled();

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rejected = vi.fn(async () => new Response("{}", { status: 400 }));
    expect(await revokeAccountAccess(await account("youtube", "t1"), rejected as unknown as typeof fetch)).toBe("failed");
    const down = vi.fn(async () => {
      throw new Error("network down");
    });
    expect(await revokeAccountAccess(await account("youtube", "t2"), down as unknown as typeof fetch)).toBe("failed");
    warn.mockRestore();
  });
});

describe("Facebook Page card", () => {
  it("can connect once the Meta app is configured, now that Page publishing is built", () => {
    expect(integrationStatus("facebook")).toMatchObject({ oauthConfigured: true });
    expect(integrationStatus("facebook").planned).toBeUndefined();
    expect(integrationStatus("instagram").oauthConfigured).toBe(true);
  });
});
