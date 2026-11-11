import { describe, expect, it, vi } from "vitest";
import { accountCapabilities, tokenWarning, type CapabilityAccount } from "@/lib/account-capabilities";
import { safeProfileImage } from "@/lib/profile-image";
import { publishRoute } from "@/lib/integrations/adapters";

// Pretend LinkedIn publishing is switched on in this environment, so the permission check is what decides.
vi.mock("@/lib/integrations/oauth", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/integrations/oauth")>();
  return { ...real, integrationStatus: (platform: string) => ({ platform, oauthConfigured: true, publishingVerified: true, reason: null }) };
});

const base: CapabilityAccount = { platform: "linkedin", accountType: "member", isDemo: false, connectionStatus: "connected", grantedScopes: ["openid", "profile", "w_member_social"], tokenExpiresAt: null, hasRefreshToken: true };
const cap = (a: Partial<CapabilityAccount>, verified = true) => Object.fromEntries(accountCapabilities({ ...base, ...a }, { publishingVerified: verified }).map((c) => [c.key, c]));

describe("account capabilities", () => {
  it("LinkedIn profile with posting permission and publishing switched on publishes directly", () => {
    const c = cap({});
    expect(c.publishing!.summary).toBe("Direct");
    expect(c.publishing!.reason).toMatch(/only after LinkedIn confirms/);
    expect(c.analytics!.summary).toBe("Needs approval");
    expect(c.history!.level).toBe("no");
  });

  it("is honest when publishing is built but not switched on, or the permission is missing", () => {
    expect(cap({}, false).publishing!.reason).toMatch(/not switched on/);
    expect(cap({ grantedScopes: ["openid"] }).publishing!.reason).toMatch(/w_member_social/);
    expect(cap({ accountType: "organization" }).publishing!.reason).toMatch(/w_organization_social/);
  });

  it("reports LinkedIn analytics from the granted permissions", () => {
    expect(cap({ grantedScopes: ["w_member_social", "r_member_postAnalytics"] }).analytics!.summary).toBe("Imported daily");
    const page = cap({ accountType: "organization", grantedScopes: ["w_organization_social", "rw_organization_admin", "r_organization_social"] });
    expect(page.analytics!.level).toBe("yes");
    expect(page.history!.level).toBe("yes");
  });

  it("never claims publishing or analytics for platforms without an adapter", () => {
    const yt = cap({ platform: "youtube", accountType: "channel", grantedScopes: [] }, true);
    expect(yt.publishing!.summary).toBe("Reminder only");
    expect(yt.analytics!.summary).toBe("Not yet");
    // Facebook Pages publish directly, but their analytics import isn't built yet.
    const fb = cap({ platform: "facebook", accountType: "page", grantedScopes: ["pages_manage_posts", "publish_video"] }, true);
    expect(fb.publishing!.summary).toBe("Direct");
    expect(fb.analytics!.summary).toBe("Not yet");
  });

  it("reports Instagram imports from the granted permissions", () => {
    const full = cap({ platform: "instagram", accountType: "business", grantedScopes: ["instagram_basic", "instagram_manage_insights"] }, true);
    expect(full.analytics!.level).toBe("yes");
    expect(full.history!.level).toBe("yes");
    const basic = cap({ platform: "instagram", accountType: "business", grantedScopes: ["instagram_basic"] });
    expect(basic.analytics!.level).toBe("partial");
    expect(basic.analytics!.reason).toMatch(/insights permission/);
  });

  it("publishes to Instagram directly only with the posting permission, publishing switched on and file storage", () => {
    const ig = { platform: "instagram", accountType: "business", grantedScopes: ["instagram_basic", "instagram_content_publish"] };
    const direct = cap(ig).publishing!;
    expect(direct).toMatchObject({ summary: "Direct", level: "partial" });
    expect(direct.reason).toMatch(/Single post, Carousel, Reel posts publish automatically.*Story posts get a reminder.*50 posts a day/);
    expect(cap({ ...ig, grantedScopes: ["instagram_basic"] }).publishing!.reason).toMatch(/instagram_content_publish/);
    expect(cap(ig, false).publishing!.reason).toMatch(/not switched on/);
    const noStorage = Object.fromEntries(accountCapabilities({ ...base, ...ig }, { publishingVerified: true, uploadsEnabled: false }).map((c) => [c.key, c]));
    expect(noStorage.publishing!.summary).toBe("Needs file storage");
  });

  it("labels demo accounts as simulated and disconnected ones as paused", () => {
    expect(Object.values(cap({ isDemo: true })).every((c) => c.level === "simulated")).toBe(true);
    expect(cap({ connectionStatus: "expired" }).publishing!.reason).toMatch(/Reconnect/);
  });

  it("warns before access lapses when it can't renew itself", () => {
    const soon = new Date(Date.now() + 5 * 86400_000);
    expect(tokenWarning({ ...base, tokenExpiresAt: soon, hasRefreshToken: false })).toMatch(/expires in 5 days/);
    expect(tokenWarning({ ...base, tokenExpiresAt: soon, hasRefreshToken: true })).toBeNull();
    expect(tokenWarning({ ...base, tokenExpiresAt: new Date(Date.now() + 60 * 86400_000), hasRefreshToken: false })).toBeNull();
  });
});

describe("publish route", () => {
  const acct = { platform: "linkedin", isDemo: false, connectionStatus: "connected", accountType: "member", grantedScopes: JSON.stringify(["openid"]) };
  it("reminds instead of attempting a LinkedIn post without the posting permission", () => {
    const r = publishRoute(acct, "post");
    expect(r.mode).toBe("reminder");
    expect(r.reason).toMatch(/posting permission/);
  });
  it("publishes directly when the permission was granted", () => {
    expect(publishRoute({ ...acct, grantedScopes: JSON.stringify(["w_member_social"]) }, "post").mode).toBe("direct");
    expect(publishRoute({ ...acct, accountType: "organization", grantedScopes: JSON.stringify(["w_member_social"]) }, "post").mode).toBe("reminder");
  });
  it("does the same for Instagram, where stories always get a reminder", () => {
    const ig = { ...acct, platform: "instagram", accountType: "business", grantedScopes: JSON.stringify(["instagram_basic", "instagram_content_publish"]) };
    expect(publishRoute(ig, "reel").mode).toBe("direct");
    expect(publishRoute(ig, "story").mode).toBe("reminder");
    const noPosting = publishRoute({ ...ig, grantedScopes: JSON.stringify(["instagram_basic"]) }, "post");
    expect(noPosting).toMatchObject({ mode: "reminder", reason: expect.stringMatching(/Instagram posting permission/) });
  });
});

describe("profile images", () => {
  it("keeps only https URLs on the platform's own image hosts", () => {
    expect(safeProfileImage("https://media.licdn.com/dms/image/abc/profile.jpg", "linkedin")).toMatch(/^https:\/\/media\.licdn\.com/);
    expect(safeProfileImage("https://scontent.xx.fbcdn.net/v/t1/p.jpg", "instagram")).not.toBeNull();
    expect(safeProfileImage("https://yt3.ggpht.com/abc=s88", "youtube")).not.toBeNull();
    expect(safeProfileImage("http://media.licdn.com/x.jpg", "linkedin")).toBeNull();
    expect(safeProfileImage("https://evil.example/licdn.com.jpg", "linkedin")).toBeNull();
    expect(safeProfileImage("https://licdn.com.evil.example/x.jpg", "linkedin")).toBeNull();
    expect(safeProfileImage("javascript:alert(1)", "linkedin")).toBeNull();
    expect(safeProfileImage(undefined, "linkedin")).toBeNull();
    expect(safeProfileImage("https://media.licdn.com/x.jpg", "x")).toBeNull();
  });
});
