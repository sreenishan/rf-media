import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { can, assignableRoles } from "@/lib/permissions";
import { featureEnabled, PLANS } from "@/lib/billing/plans";
import { growthAdvice } from "@/lib/analytics/advisor";
import { campaignRoi, formatRoi } from "@/lib/roi";
import { conversion, rate, totalConversion } from "@/lib/conversion";
import { scoreContent, type ScoreInput } from "@/lib/ai/score";
import { composeDigest, type DigestInput } from "@/lib/digest/compose";
import { extractHashtags, hashtagPerformance, strongHashtags } from "@/lib/analytics/hashtags";
import { encryptSecret, decryptSecret, sha256, signValue, verifySignedValue } from "@/lib/crypto";
import { buildUtmUrl, suggestUtm, normalizeUtmValue, deviceTypeFromUserAgent, referrerHost } from "@/lib/utm";
import { applyRazorpayEvent, GRACE_DAYS } from "@/lib/billing/webhook";
import { verifyWebhookSignature } from "@/lib/billing/razorpay";
import { composeCaption, reviewContent, validateForPlatform } from "@/lib/ai/review";
import { offlineTemplate, flagUnsupportedClaims } from "@/lib/ai/generate";
import {
  addDaysKey, addLocalDays, canonicalTimeZone, dayKey, formatWithZone, localTimeTag, nextWeekdayAt, postZone, timeZoneLabel, timeZoneLabelFor, timeZoneOptions, utcToZonedWallTime, wallTimeExists, zonedWallTimeToUtc,
} from "@/lib/time";
import { generateWeeklyPlan, similarity } from "@/lib/strategy";
import { signUpSchema, contentSchema } from "@/lib/validation";

describe("growth advisor", () => {
  const post = (format: string, reach: number, likes: number, pillar: string | null = null) => ({
    format, pillar, reach, impressions: null, likes, comments: 0, shares: 0, saves: 0, linkClicks: null, videoViews: null,
  });
  const label = (f: string) => ({ reel: "Reel", post: "Single post", carousel: "Carousel" })[f] ?? f;

  it("explains a drop, names the stronger format and pillar, and suggests a time to test", () => {
    const posts = [
      ...Array.from({ length: 4 }, () => post("reel", 1000, 120, "Education")),
      ...Array.from({ length: 6 }, () => post("post", 1000, 50, null)),
    ];
    const prevPosts = Array.from({ length: 16 }, () => post("reel", 1000, 100, "Education"));
    const out = growthAdvice({
      days: 30, posts, prevPosts, formatLabel: label,
      bestTime: { day: 4, window: 1, label: "Thu 9 am–12 pm", index: 1.3, samples: 4, confidence: "low", liftPercent: 30 },
    });
    expect(out.status).toBe("ok");
    expect(out.trend).toBe("down");
    expect(out.headline).toMatch(/fell 22%.*10\.0% → 7\.8%/);
    const kinds = out.insights.map((i) => i.kind);
    expect(kinds).toEqual(expect.arrayContaining(["frequency", "format", "pillar", "weak_format", "time"]));
    expect(out.insights.find((i) => i.kind === "format")!.evidence).toMatch(/down from 16/);
    expect(out.suggestion).toBe("Try publishing more reels about “Education” and test posting on Thu 9 am–12 pm.");
  });

  it("says so instead of guessing when there are too few posts", () => {
    const out = growthAdvice({ days: 30, posts: [post("reel", 100, 5)], prevPosts: [], bestTime: null, formatLabel: label });
    expect(out.status).toBe("insufficient");
    expect(out.insights).toEqual([]);
  });

  it("doesn't call a small group a winner", () => {
    const posts = [post("reel", 1000, 300), post("reel", 1000, 300), ...Array.from({ length: 6 }, () => post("post", 1000, 50))];
    const out = growthAdvice({ days: 30, posts, prevPosts: [], bestTime: null, formatLabel: label });
    expect(out.insights.find((i) => i.kind === "format")).toBeUndefined();
    expect(out.trend).toBe("unknown");
  });
});

describe("hashtag insights", () => {
  const post = (caption: string, likes: number) => ({ caption, reach: 1000, impressions: null, likes, comments: 0, shares: 0, saves: 0 });

  it("extracts hashtags in any script, once each, lower-cased", () => {
    expect(extractHashtags("Fresh bread! #MilletBread #chennai_eats #MilletBread #சென்னை no#tag? #2026")).toEqual(["milletbread", "chennai_eats", "சென்னை", "2026"]);
    expect(extractHashtags("No tags here")).toEqual([]);
  });

  it("compares hashtags used 3+ times with the overall rate", () => {
    const posts = [
      ...Array.from({ length: 4 }, () => post("Review #happycustomers #bakery", 120)),
      ...Array.from({ length: 4 }, () => post("Sale #offer #bakery", 40)),
      post("Once #rare", 80),
    ];
    const out = hashtagPerformance(posts);
    expect(out.status).toBe("ok");
    expect(out.tags.map((t) => t.tag)).toEqual(["happycustomers", "bakery", "offer"]);
    expect(out.rareCount).toBe(1);
    expect(strongHashtags(out).map((t) => t.tag)).toEqual(["happycustomers"]);
  });

  it("reads Hindi hashtags whole", () => {
    expect(extractHashtags("नई ब्रेड #ताज़ा_ब्रेड")).toEqual(["ताज़ा_ब्रेड"]);
  });

  it("says there isn't enough data when few posts use hashtags", () => {
    const out = hashtagPerformance([post("#a", 10), post("#a", 10), post("#a", 10), post("plain", 10)]);
    expect(out.status).toBe("insufficient");
  });
});

describe("weekly digest", () => {
  const input: DigestInput = {
    userName: "Asha Raman", workspaceName: "Sunrise Bakery", periodLabel: "28 Oct – 4 Nov", isDemo: false,
    kpis: { posts: 9, postsPrev: 11, reach: 12340, reachChange: 6.4, engagementRate: 7.3, engagementRateChange: -0.2, followerChange: 25, clicks: 64, clicksChange: 3, leads: 2, leadsPrev: 0, wonRevenue: 1500 },
    advisor: { headline: "Your engagement rate held steady at 7.3%.", suggestion: "Try publishing more reels." },
    upcoming: [{ when: "Thu, 6 Nov, 9:00 am", platform: "LinkedIn", title: "We're hiring bakers" }],
    links: { dashboard: "https://x.test/app", calendar: "https://x.test/app/calendar", settings: "https://x.test/app/settings", unsubscribe: "https://x.test/unsubscribe?m=1&t=2" },
  };

  it("summarises last week, the advisor and this week's posts", () => {
    const { subject, text } = composeDigest(input);
    expect(subject).toBe("Sunrise Bakery: your week on social, reach up 6%");
    expect(text).toMatch(/^Hi Asha,/);
    expect(text).toContain("- Reach: 12,340 (up 6% vs the week before)");
    expect(text).toContain("- Engagement rate: 7.3% (down 0.2 pts)");
    expect(text).toContain("- New leads: 2 (0 the week before)");
    expect(text).toContain("- Won revenue: ₹1,500 (entered by your team)");
    expect(text).toContain("Try publishing more reels.");
    expect(text).toContain("- Thu, 6 Nov, 9:00 am · LinkedIn · We're hiring bakers");
    expect(text).toContain("Stop these emails: https://x.test/unsubscribe?m=1&t=2");
    expect(text).not.toContain("demo account");
  });

  it("nudges to plan when nothing is scheduled, and labels demo data", () => {
    const { subject, text } = composeDigest({ ...input, isDemo: true, upcoming: [], kpis: { ...input.kpis, reachChange: 2, wonRevenue: 0 } });
    expect(subject).toBe("Sunrise Bakery: your week on social");
    expect(text).toContain("Nothing scheduled yet. Plan your week: https://x.test/app/calendar");
    expect(text).toContain("demo account");
    expect(text).not.toContain("Won revenue");
  });

  it("signs unsubscribe links so they can't be forged or reused for another purpose", () => {
    const sig = signValue("digest-unsubscribe", "member-1");
    expect(verifySignedValue("digest-unsubscribe", "member-1", sig)).toBe(true);
    expect(verifySignedValue("digest-unsubscribe", "member-2", sig)).toBe(false);
    expect(verifySignedValue("other-purpose", "member-1", sig)).toBe(false);
  });
});

describe("content score", () => {
  const base: ScoreInput = {
    platform: "instagram", format: "reel", goal: "leads",
    hook: "Fresh millet bread this Sunday!",
    caption: "Baked at 7 am at our Anna Nagar kitchen. Soft crumb, nutty flavour and perfect with chai.",
    cta: "DM us to pre-order", hashtags: ["milletbread", "chennaieats", "freshbaked", "bakery"], reviewFlags: [],
    pillarName: "Education",
    scheduledAt: "2026-11-05T04:00:00.000Z", // Thu 9:30 am IST
    timeZone: "Asia/Kolkata",
    bestTimes: [{ day: 4, startHour: 9, label: "Thu 9 am–12 pm" }],
    performance: { overall: 7, byFormat: { reel: { er: 9, posts: 8 } }, byPillar: { Education: { er: 8, posts: 6 } } },
    formatLabel: (f) => (f === "reel" ? "Reel" : f),
  };

  it("gives full marks to a complete post in a strong format, pillar and time", () => {
    const out = scoreContent(base);
    expect(out.total).toBe(100);
    expect(out.grade).toBe("strong");
    expect(out.parts.reduce((s, p) => s + p.max, 0)).toBe(100);
  });

  it("explains every missing point", () => {
    const out = scoreContent({ ...base, cta: "", hook: "", hashtags: [], pillarName: null, scheduledAt: null, caption: "Hi [add the price]" });
    const reason = (k: string) => out.parts.find((p) => p.key === k)!;
    expect(reason("cta").points).toBe(0);
    expect(reason("hook").points).toBe(0);
    expect(reason("review").reason).toMatch(/\[add the price\]/);
    expect(reason("timing").reason).toMatch(/Thu 9 am–12 pm/);
    expect(out.grade).toBe("needs_work");
  });

  it("stays neutral instead of guessing when there's little history", () => {
    const out = scoreContent({ ...base, performance: { overall: 7, byFormat: { reel: { er: 2, posts: 2 } }, byPillar: {} }, bestTimes: [] });
    expect(out.parts.find((p) => p.key === "format")!.reason).toMatch(/Not enough past reel posts/);
    expect(out.parts.find((p) => p.key === "timing")!.points).toBe(7);
  });

  it("scores a format that underperforms lower", () => {
    const out = scoreContent({ ...base, performance: { overall: 7, byFormat: { reel: { er: 4, posts: 10 } }, byPillar: {} } });
    expect(out.parts.find((p) => p.key === "format")!.points).toBe(3);
  });
  it("names single posts naturally", () => {
    const out = scoreContent({ ...base, format: "post", formatLabel: () => "Single post", performance: { overall: 7, byFormat: { post: { er: 6, posts: 10 } }, byPillar: {} } });
    expect(out.parts.find((p) => p.key === "format")!.reason).toMatch(/^Your single posts average 6\.0%/);
  });
});

describe("conversion rates", () => {
  it("calculates click → lead and lead → won", () => {
    const c = conversion({ clicks: 400, leads: 10, won: 3, revenue: 4500 });
    expect(c.clickToLead).toEqual({ value: 2.5, display: "2.5%", smallSample: false });
    expect(c.leadToWon).toEqual({ value: 30, display: "30.0%", smallSample: true });
  });

  it("handles zero, tiny and over-100% cases honestly", () => {
    expect(rate(3, 0).display).toBe("—");
    expect(rate(1, 5000).display).toBe("<0.1%");
    expect(rate(5, 2).display).toBe(">100%");
    expect(rate(5, 2).smallSample).toBe(true);
  });

  it("totals by adding counts, not averaging percentages", () => {
    const t = totalConversion([
      { clicks: 100, leads: 10, won: 5, revenue: 1000 },
      { clicks: 900, leads: 10, won: 0, revenue: 0 },
    ]);
    expect(t.clickToLead.display).toBe("2.0%");
    expect(t.leadToWon.display).toBe("25.0%");
    expect(t.revenue).toBe(1000);
  });
});

describe("campaign ROI", () => {
  it("calculates ROI, cost per lead and revenue per rupee", () => {
    expect(campaignRoi({ spend: 5000, revenue: 12500, leads: 10 })).toEqual({ roi: 150, costPerLead: 500, revenuePerRupee: 2.5 });
    expect(campaignRoi({ spend: 10000, revenue: 4000, leads: 0 })).toEqual({ roi: -60, costPerLead: null, revenuePerRupee: 0.4 });
  });
  it("doesn't calculate ROI without spend", () => {
    expect(campaignRoi({ spend: null, revenue: 9000, leads: 3 }).roi).toBeNull();
    expect(campaignRoi({ spend: 0, revenue: 9000, leads: 3 }).roi).toBeNull();
  });
  it("formats ROI with a sign", () => {
    expect(formatRoi(150)).toBe("+150%");
    expect(formatRoi(-60.4)).toBe("−60%");
    expect(formatRoi(0)).toBe("0%");
    expect(formatRoi(null)).toBe("—");
  });
});

describe("plan features", () => {
  it("unlocks every feature during an active trial, including Agency-only ones", () => {
    const trial = { trialing: true, readOnly: false };
    expect(featureEnabled(PLANS.growth, "campaigns", trial)).toBe(true);
    expect(featureEnabled(PLANS.growth, "leads", trial)).toBe(true);
    expect(featureEnabled(PLANS.starter, "audit", trial)).toBe(true);
  });
  it("limits paid plans to their own features", () => {
    const paid = { trialing: false, readOnly: false };
    expect(featureEnabled(PLANS.growth, "campaigns", paid)).toBe(false);
    expect(featureEnabled(PLANS.growth, "audit", paid)).toBe(true);
    expect(featureEnabled(PLANS.agency, "leads", paid)).toBe(true);
  });
  it("locks everything once a trial or plan has lapsed", () => {
    expect(featureEnabled(PLANS.agency, "leads", { trialing: true, readOnly: true })).toBe(false);
    expect(featureEnabled(PLANS.agency, "leads", { trialing: false, readOnly: true })).toBe(false);
  });
});

describe("roles & permissions", () => {
  it("enforces the role matrix", () => {
    expect(can("owner", "billing.manage")).toBe(true);
    expect(can("admin", "billing.manage")).toBe(false);
    expect(can("editor", "content.approve")).toBe(false);
    expect(can("approver", "content.approve")).toBe(true);
    expect(can("client", "content.create")).toBe(false);
    expect(can("analyst", "revenue.manage")).toBe(true);
    expect(can("hacker", "view")).toBe(false);
    expect(can(null, "view")).toBe(false);
  });
  it("never lets anyone assign owner, and only owners create admins", () => {
    expect(assignableRoles("owner")).not.toContain("owner");
    expect(assignableRoles("owner")).toContain("admin");
    expect(assignableRoles("admin")).not.toContain("admin");
    expect(assignableRoles("editor")).toEqual([]);
  });
});

describe("token encryption", () => {
  it("round-trips and detects tampering", () => {
    const enc = encryptSecret("access-token-123");
    expect(enc).not.toContain("access-token-123");
    expect(decryptSecret(enc)).toBe("access-token-123");
    const parts = enc.split(".");
    parts[3] = parts[3]!.slice(0, -2) + (parts[3]!.endsWith("AA") ? "BB" : "AA");
    expect(() => decryptSecret(parts.join("."))).toThrow();
  });
  it("uses unique IVs", () => {
    expect(encryptSecret("x")).not.toBe(encryptSecret("x"));
    expect(sha256("a")).toHaveLength(64);
  });
});

describe("UTM & tracked links", () => {
  it("preserves existing params and hash, overwrites utm_*", () => {
    const url = buildUtmUrl("https://shop.test/menu?ref=bio&utm_source=old#top", { source: "Instagram", medium: "social", campaign: "Diwali Sale 2026" });
    const u = new URL(url);
    expect(u.searchParams.get("ref")).toBe("bio");
    expect(u.searchParams.get("utm_source")).toBe("instagram");
    expect(u.searchParams.get("utm_campaign")).toBe("diwali_sale_2026");
    expect(u.hash).toBe("#top");
  });
  it("rejects non-http destinations", () => {
    expect(() => buildUtmUrl("javascript:alert(1)", { source: "x" })).toThrow();
  });
  it("suggests defaults and logs only coarse data", () => {
    expect(suggestUtm({ campaignName: "Brunch Launch", platform: "instagram" })).toMatchObject({ source: "instagram", medium: "social", campaign: "brunch_launch" });
    expect(normalizeUtmValue("  Hello World! ")).toBe("hello_world");
    expect(deviceTypeFromUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)")).toBe("mobile");
    expect(referrerHost("https://l.instagram.com/?u=secret")).toBe("l.instagram.com");
  });
});

describe("billing webhooks", () => {
  const now = new Date("2026-11-01T00:00:00Z");
  it("activates, records paid invoices, and applies a grace period on failure", () => {
    const sub = { id: "sub_1", current_start: 1793500000, current_end: 1796100000, notes: { workspace_id: "w1", plan_id: "growth" } };
    const charged = applyRazorpayEvent({ event: "subscription.charged", payload: { subscription: { entity: sub }, payment: { entity: { id: "pay_1", amount: 199900, currency: "INR" } } } }, now);
    expect(charged.patch).toMatchObject({ status: "active", planId: "growth", graceUntil: null });
    expect(charged.invoice).toMatchObject({ amount: 199900, status: "paid" });
    const pending = applyRazorpayEvent({ event: "subscription.pending", payload: { subscription: { entity: sub } } }, now);
    expect(pending.patch?.status).toBe("past_due");
    expect(pending.patch?.graceUntil?.getTime()).toBe(now.getTime() + GRACE_DAYS * 86400_000);
    const cancelled = applyRazorpayEvent({ event: "subscription.cancelled", payload: { subscription: { entity: sub } } }, now);
    expect(cancelled.patch?.status).toBe("canceled");
  });
  it("verifies HMAC signatures over the raw body", () => {
    const body = JSON.stringify({ event: "subscription.activated" });
    const sig = createHmac("sha256", "whsec").update(body).digest("hex");
    expect(verifyWebhookSignature(body, sig, "whsec")).toBe(true);
    expect(verifyWebhookSignature(body + " ", sig, "whsec")).toBe(false);
    expect(verifyWebhookSignature(body, null, "whsec")).toBe(false);
  });
});

describe("content safety & platform validation", () => {
  it("flags unsupported claims and avoid-list terms", () => {
    const flags = reviewContent(
      { platform: "instagram", caption: "Guaranteed results! 100% painless. Voted #1 in Chennai, cheap prices.", hashtags: [] },
      { avoidTerms: ["cheap"] },
    );
    expect(flags.some((f) => /guarantee/i.test(f))).toBe(true);
    expect(flags.some((f) => /100%/.test(f))).toBe(true);
    expect(flags.some((f) => /Superlative/.test(f))).toBe(true);
    expect(flags.some((f) => /avoid list/.test(f))).toBe(true);
  });
  it("blocks scheduling while AI placeholders are unfilled", () => {
    const v = validateForPlatform({ platform: "linkedin", format: "post", caption: "Our [add the seasonal theme] cake is here.", hashtags: [], mediaCount: 0 });
    expect(v.some((x) => x.level === "error" && /\[add the seasonal theme\]/.test(x.message))).toBe(true);
    expect(validateForPlatform({ platform: "linkedin", format: "post", caption: "Our mango cake is here.", hashtags: [], mediaCount: 0 }).filter((x) => x.level === "error")).toEqual([]);
  });
  it("blocks over-limit captions, missing media and unsupported formats", () => {
    const long = validateForPlatform({ platform: "linkedin", format: "post", caption: "a".repeat(3100), hashtags: [], mediaCount: 0 });
    expect(long.some((v) => v.level === "error" && /3000/.test(v.message))).toBe(true);
    const ig = validateForPlatform({ platform: "instagram", format: "post", caption: "hi", hashtags: [], mediaCount: 0 });
    expect(ig.some((v) => v.level === "error" && /media/.test(v.message))).toBe(true);
    const fmt = validateForPlatform({ platform: "linkedin", format: "reel", caption: "hi", hashtags: [], mediaCount: 1 });
    expect(fmt.some((v) => /doesn't support/.test(v.message))).toBe(true);
    expect(validateForPlatform({ platform: "linkedin", format: "post", caption: "Hello", hashtags: ["a"], mediaCount: 0 })).toEqual([]);
  });
  it("composes hook, caption, CTA and hashtags without duplication", () => {
    expect(composeCaption({ hook: "Hook", caption: "Body", cta: "Book now", hashtags: ["cafe", "#brunch"] })).toBe("Hook\n\nBody\n\nBook now\n\n#cafe #brunch");
  });
  it("offline template never invents facts — it uses placeholders and flags them", () => {
    const out = offlineTemplate(
      { platform: "instagram", format: "reel", goal: "leads", topic: "Weekend brunch", tone: "friendly", language: "English", length: "medium", cta: "", include: "", exclude: "" },
      { businessName: "Bloom", category: "Cafe", audienceDescription: "", location: "", productsServices: [], differentiators: "", offers: "", ctaPreferences: [], avoidTerms: [], complianceNotes: "", website: "" },
      null,
    );
    expect(out.caption).toMatch(/\[/);
    expect(out.script.length).toBeGreaterThan(0);
    expect(out.reviewFlags.length).toBeGreaterThan(0);
    expect(out.caption).not.toMatch(/\d+%/);
  });
  it("flags claims the AI added that aren't in the brief or brand profile", () => {
    const draft = {
      hook: "Rise and shine with our brand-new millet bread this Sunday!",
      caption: "Crafted with locally sourced millet, baked fresh at 7am every Sunday. Our bakers have perfected the recipe. Pre-order now — limited batches each week!",
      script: "", cta: "Pre-order now", hashtags: [], altText: "", rationale: "", platformNotes: "", reviewFlags: [],
    };
    const brief = "Topic: This Sunday we launch a new millet bread, baked fresh at 7 am. Invite people to pre-order.";
    const flags = flagUnsupportedClaims(draft, brief).reviewFlags.join("\n");
    expect(flags).toMatch(/locally sourced/i);
    expect(flags).toMatch(/every Sunday/i);
    expect(flags).toMatch(/limited batches/i);
    expect(flags).toMatch(/perfected/i);
  });
  it("flags invented offers, events, partnerships and customer stories", () => {
    const draft = {
      hook: "Free coffee with any loaf this weekend!",
      caption: "We partnered with a local school for breakfast, and our bake-off is on Saturday. One customer review said it all.",
      script: "", cta: "", hashtags: [], altText: "", rationale: "", platformNotes: "", reviewFlags: [],
    };
    const flags = flagUnsupportedClaims(draft, "Business: Sunrise Bakery. Audience: office workers in Chennai.").reviewFlags.join("\n");
    expect(flags).toMatch(/free coffee/i);
    expect(flags).toMatch(/partnered with/i);
    expect(flags).toMatch(/customer review/i);
  });
  it("matches claims written with Unicode hyphens", () => {
    const draft = { hook: "", caption: "A limited‑time seasonal cake is coming.", script: "", cta: "", hashtags: [], altText: "", rationale: "", platformNotes: "", reviewFlags: [] };
    expect(flagUnsupportedClaims(draft, "Business: Sunrise Bakery.").reviewFlags.join("\n")).toMatch(/limited-time/i);
  });
  it("does not flag claims that the brief or brand profile states", () => {
    const draft = {
      hook: "Fresh every Sunday", caption: "Made with locally sourced millet.", script: "", cta: "", hashtags: [], altText: "", rationale: "", platformNotes: "", reviewFlags: ["existing"],
    };
    const out = flagUnsupportedClaims(draft, "Differentiators: locally sourced millet. Topic: new bread, baked every Sunday.");
    expect(out.reviewFlags).toEqual(["existing"]);
  });
});

describe("timezones", () => {
  it("converts wall time in a timezone to UTC and back", () => {
    const utc = zonedWallTimeToUtc("2026-11-04T18:00", "Asia/Kolkata");
    expect(utc.toISOString()).toBe("2026-11-04T12:30:00.000Z");
    expect(utcToZonedWallTime(utc, "Asia/Kolkata")).toBe("2026-11-04T18:00");
    expect(dayKey(new Date("2026-11-04T20:00:00Z"), "Asia/Kolkata")).toBe("2026-11-05");
  });
  it("handles daylight-saving transitions", () => {
    // US DST ends 2026-11-01; 09:00 EST = 14:00 UTC, 09:00 EDT the day before = 13:00 UTC.
    expect(zonedWallTimeToUtc("2026-11-02T09:00", "America/New_York").toISOString()).toBe("2026-11-02T14:00:00.000Z");
    expect(zonedWallTimeToUtc("2026-10-31T09:00", "America/New_York").toISOString()).toBe("2026-10-31T13:00:00.000Z");
  });

  it("follows one rule at clock changes everywhere: a skipped time moves forward, a repeated time is the earlier moment", () => {
    // Skipped hours: New York 14 Mar 2027 02:00→03:00 EDT, London 28 Mar 2027 01:00→02:00 BST. Both move forward by the gap.
    expect(zonedWallTimeToUtc("2027-03-14T02:30", "America/New_York").toISOString()).toBe("2027-03-14T07:30:00.000Z"); // 03:30 EDT
    expect(zonedWallTimeToUtc("2027-03-28T01:30", "Europe/London").toISOString()).toBe("2027-03-28T01:30:00.000Z"); // 02:30 BST
    expect(wallTimeExists("2027-03-14T02:30", "America/New_York")).toBe(false);
    expect(wallTimeExists("2027-03-14T03:30", "America/New_York")).toBe(true);
    // Repeated hours: London 25 Oct 2026 and New York 1 Nov 2026 take the earlier (summer-time) moment.
    expect(zonedWallTimeToUtc("2026-10-25T01:30", "Europe/London").toISOString()).toBe("2026-10-25T00:30:00.000Z");
    expect(zonedWallTimeToUtc("2026-11-01T01:30", "America/New_York").toISOString()).toBe("2026-11-01T05:30:00.000Z");
  });

  it("moves by local days, so the local time survives a clock change", () => {
    expect(addDaysKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysKey("2028-03-01", -1)).toBe("2028-02-29");
    // Sat 24 Oct 2026 10:00 BST → Sun 25 Oct 10:00 GMT (25 hours later, not 24).
    expect(addLocalDays(new Date("2026-10-24T09:00:00Z"), 1, "Europe/London").toISOString()).toBe("2026-10-25T10:00:00.000Z");
    // Sat 31 Oct 2026 6:00 pm EDT → Sun 1 Nov 6:00 pm EST.
    expect(addLocalDays(new Date("2026-10-31T22:00:00Z"), 1, "America/New_York").toISOString()).toBe("2026-11-01T23:00:00.000Z");
    // India has no clock changes: exactly a day.
    expect(addLocalDays(new Date("2026-11-04T12:30:00Z"), 7, "Asia/Kolkata").toISOString()).toBe("2026-11-11T12:30:00.000Z");
    // Only the date changes: seconds stay, and so does the clock-change rule (London 28 Mar 2027 01:30 doesn't exist, so 02:30 BST).
    expect(addLocalDays(new Date("2026-10-24T09:00:30.250Z"), 1, "Europe/London").toISOString()).toBe("2026-10-25T10:00:30.250Z");
    expect(addLocalDays(new Date("2027-03-27T01:30:00Z"), 1, "Europe/London").toISOString()).toBe("2027-03-28T01:30:00.000Z");
  });

  it("finds where a weekly window next starts by local dates, also on the day the clocks change", () => {
    const next = (day: number, hour: number, zone: string, after: string) => nextWeekdayAt(day, hour, zone, new Date(after))?.toISOString();
    // London, Sat 27 Mar 2027 11:30 pm GMT: "Sun 9 am" is the next morning, 9:00 BST (24-hour steps jumped to 4 Apr).
    expect(next(0, 9, "Europe/London", "2027-03-27T23:30:00Z")).toBe("2027-03-28T08:00:00.000Z");
    // New York, Sat 13 Mar 2027 11:30 pm EST: Sun 14 Mar 9:00 am EDT.
    expect(next(0, 9, "America/New_York", "2027-03-14T04:30:00Z")).toBe("2027-03-14T13:00:00.000Z");
    // When the clocks go back: London Sun 25 Oct 2026 9:00 GMT, New York Sun 1 Nov 2026 9:00 EST.
    expect(next(0, 9, "Europe/London", "2026-10-24T22:30:00Z")).toBe("2026-10-25T09:00:00.000Z");
    expect(next(0, 9, "America/New_York", "2026-11-01T03:30:00Z")).toBe("2026-11-01T14:00:00.000Z");
    // Later today when it hasn't started yet, a week ahead when it has (Tue 24 Nov 2026, India).
    expect(next(2, 18, "Asia/Kolkata", "2026-11-24T06:00:00Z")).toBe("2026-11-24T12:30:00.000Z");
    expect(next(2, 18, "Asia/Kolkata", "2026-11-24T13:00:00Z")).toBe("2026-12-01T12:30:00.000Z");
    // From 12:05 am on a Sunday, "Sun 12–6 am" has started: the next Sunday's (the old 8-step loop found none).
    expect(next(0, 0, "Asia/Kolkata", "2026-11-28T18:35:00Z")).toBe("2026-12-05T18:30:00.000Z");
  });

  it("gives each post its account's zone when set, otherwise the workspace's", () => {
    expect(postZone({ timezone: "Europe/London" }, "Asia/Kolkata")).toBe("Europe/London");
    expect(postZone({ timezone: null }, "Asia/Kolkata")).toBe("Asia/Kolkata");
    expect(postZone(null, "Asia/Kolkata")).toBe("Asia/Kolkata");
  });

  it("accepts only real zone names, under their current name", () => {
    expect(canonicalTimeZone("Asia/Calcutta")).toBe("Asia/Kolkata");
    expect(canonicalTimeZone("  asia/kolkata ")).toBe("Asia/Kolkata");
    expect(canonicalTimeZone("Europe/Kiev")).toBe("Europe/Kyiv");
    expect(canonicalTimeZone("utc")).toBe("UTC");
    for (const bad of ["EST", "IST", "GMT+5:30", "India", "Kolkata", "Etc/GMT+5", "Mars/Olympus", ""]) expect(canonicalTimeZone(bad), bad).toBeNull();
  });

  it("maps the old names Chrome and Node still list to the current ones, whichever name comes in", () => {
    for (const [old, current] of [
      ["America/Godthab", "America/Nuuk"],
      ["America/Indianapolis", "America/Indiana/Indianapolis"],
      ["America/Louisville", "America/Kentucky/Louisville"],
      ["America/Cordoba", "America/Argentina/Cordoba"],
      ["Pacific/Enderbury", "Pacific/Kanton"],
    ]) {
      expect(canonicalTimeZone(old!), old).toBe(current);
      expect(canonicalTimeZone(current!), current).toBe(current);
    }
    expect(canonicalTimeZone("US/Eastern")).toBe("America/New_York");
  });

  it("lists every zone for the picker once, under its canonical name, with UTC", () => {
    const zones = timeZoneOptions();
    expect(zones.length).toBeGreaterThan(300);
    expect(zones).toEqual(expect.arrayContaining(["UTC", "Asia/Kolkata", "Europe/London", "America/New_York", "America/Nuuk", "Europe/Kyiv"]));
    for (const old of ["Asia/Calcutta", "America/Godthab", "Europe/Kiev"]) expect(zones, old).not.toContain(old);
    expect(new Set(zones).size).toBe(zones.length);
    expect([...zones].sort()).toEqual(zones);
    // What the picker offers is exactly what the server stores.
    expect(zones.filter((z) => canonicalTimeZone(z) !== z)).toEqual([]);
  });

  it("labels a zone with the offset of the time shown, and tags a post's own local time only when it differs", () => {
    expect(timeZoneLabel("Europe/London", new Date("2026-12-01T10:00:00Z"))).toBe("Europe/London (GMT)");
    expect(timeZoneLabel("Europe/London", new Date("2027-07-01T10:00:00Z"))).not.toBe("Europe/London (GMT)");
    expect(localTimeTag("2026-12-01T04:30:00Z", "Europe/London", "Asia/Kolkata")).toBe("4:30 am London");
    expect(localTimeTag("2026-12-01T04:30:00Z", "Asia/Kolkata", "Asia/Kolkata")).toBeNull();
    // Different names, same time at that moment (London and Lisbon in winter): nothing to tag.
    expect(localTimeTag("2026-12-01T10:00:00Z", "Europe/Lisbon", "Europe/London")).toBeNull();
    expect(formatWithZone("2026-12-01T04:30:00Z", "Asia/Kolkata")).toMatch(/10:00\s?am \(GMT\+5:30\)$/i);
  });

  it("labels a page of many times with each offset in force at them, in time order", () => {
    const days = (start: string, n: number) => Array.from({ length: n }, (_, k) => `${addDaysKey(start, k)}T12:00:00Z`);
    // The October 2026 month grid (28 Sep to 8 Nov) spans London's clock change on 25 Oct; November's doesn't.
    expect(timeZoneLabelFor("Europe/London", days("2026-09-28", 42))).toBe("Europe/London (GMT+1 / GMT)");
    expect(timeZoneLabelFor("Europe/London", days("2026-10-26", 42))).toBe("Europe/London (GMT)");
    // A week grid: 19–25 Oct 2026 includes the change, 26 Oct–1 Nov doesn't. New York's March 2027 changes on the 14th.
    expect(timeZoneLabelFor("Europe/London", days("2026-10-19", 7))).toBe("Europe/London (GMT+1 / GMT)");
    expect(timeZoneLabelFor("America/New_York", days("2027-03-01", 42))).toBe("America/New York (EST / EDT)");
    expect(timeZoneLabelFor("Asia/Kolkata", days("2026-10-01", 42))).toBe("Asia/Kolkata (GMT+5:30)");
    // Times in any order are read in time order; with none, the label for now.
    expect(timeZoneLabelFor("Europe/London", ["2027-07-01T10:00:00Z", "2026-12-01T10:00:00Z"])).toBe("Europe/London (GMT / GMT+1)");
    expect(timeZoneLabelFor("Asia/Kolkata", [])).toBe(timeZoneLabel("Asia/Kolkata"));
  });
});

describe("weekly planning", () => {
  it("detects near-duplicate ideas", () => {
    expect(similarity("3 tips for weekend brunch", "Three tips for your weekend brunch")).toBeGreaterThan(0.5);
    expect(similarity("Meet the team", "Diwali offer on cakes")).toBe(0);
  });
  it("creates one idea per requested day, ordered, using best slots and flagging duplicates", () => {
    const items = generateWeeklyPlan({
      weekStart: "2026-11-09",
      postsPerWeek: 3,
      accounts: [{ id: "a1", platform: "instagram", formats: ["post", "reel"], bestFormat: "reel", bestSlots: [{ day: 3, hour: 18 }] }],
      pillars: [
        { id: "p1", name: "Education", objective: "awareness", engagementRate: 6, posts: 10 },
        { id: "p2", name: "Offers", objective: "sales", engagementRate: 3, posts: 8 },
      ],
      products: ["weekend brunch"],
      existingTitles: ["A quick tip about weekend brunch"],
      existingDays: [],
    });
    expect(items).toHaveLength(3);
    expect(items.map((i) => i.date)).toEqual([...items.map((i) => i.date)].sort());
    const wed = items.find((i) => i.date === "2026-11-11");
    expect(wed?.time).toBe("18:00");
    expect(items.every((i) => i.format === "reel")).toBe(true);
    expect(items.some((i) => i.duplicateOf)).toBe(true);
  });

  const weekBase = { pillars: [{ id: "p1", name: "Education", objective: "awareness", engagementRate: 6, posts: 10 }], products: [], existingTitles: [], existingDays: [] };
  const weekday = (key: string) => new Date(`${key}T12:00:00Z`).getUTCDay();

  it("puts every slot on its own weekday, whichever day the week starts", () => {
    // Wed 25 Nov 2026: the week runs to Tue 1 Dec, so Monday's best window is Mon 30 Nov (never Wed 25 Nov).
    const items = generateWeeklyPlan({
      ...weekBase,
      weekStart: "2026-11-25",
      postsPerWeek: 3,
      accounts: [{ id: "a1", platform: "instagram", formats: ["post"], bestFormat: null, bestSlots: [{ day: 1, hour: 18 }] }],
    });
    expect(items.map((i) => [i.date, weekday(i.date), i.time])).toEqual([
      ["2026-11-25", 3, "18:00"],
      ["2026-11-27", 5, "10:00"],
      ["2026-11-30", 1, "18:00"],
    ]);
    expect(items.find((i) => i.date === "2026-11-30")!.why).toMatch(/best-performing windows/);
    // A Monday start is unchanged: Mon 9 Nov to Sun 15 Nov.
    const monday = generateWeeklyPlan({ ...weekBase, weekStart: "2026-11-09", postsPerWeek: 7, accounts: [{ id: "a1", platform: "instagram", formats: ["post"], bestFormat: null }] });
    expect(monday.map((i) => [i.date, weekday(i.date)])).toEqual([1, 2, 3, 4, 5, 6, 0].map((d, i) => [addDaysKey("2026-11-09", i), d]));
  });

  it("places each account's ideas in that account's own best windows", () => {
    const items = generateWeeklyPlan({
      ...weekBase,
      weekStart: "2026-11-09",
      postsPerWeek: 3,
      accounts: [
        { id: "ldn", platform: "instagram", formats: ["post"], bestFormat: null, bestSlots: [{ day: 2, hour: 18 }] },
        { id: "ind", platform: "linkedin", formats: ["post"], bestFormat: null, bestSlots: [{ day: 4, hour: 12 }] },
      ],
    });
    // ldn takes its Tuesday evening, ind its Thursday noon; ldn's second idea has no best day left, so a default time.
    expect(items.map((i) => [i.accountId, i.date, i.time])).toEqual([
      ["ldn", "2026-11-09", "10:00"],
      ["ldn", "2026-11-10", "18:00"],
      ["ind", "2026-11-12", "12:00"],
    ]);
  });

  it("flags a day that already has a post by the account's own dates, not the workspace's", () => {
    // A post at Mon 9 Nov 8:30 pm New York is Tue 10 Nov in an India workspace: for a New York account it's Monday.
    const items = generateWeeklyPlan({
      ...weekBase,
      existingDays: ["2026-11-10"],
      weekStart: "2026-11-09",
      postsPerWeek: 2,
      accounts: [{ id: "ny", platform: "linkedin", formats: ["post"], bestFormat: null, busyDays: ["2026-11-09"] }],
    });
    const why = (date: string) => items.find((i) => i.date === date)!.why;
    expect(items.map((i) => i.date)).toEqual(["2026-11-09", "2026-11-11"]);
    expect(why("2026-11-09")).toMatch(/already have a post this day/);
    expect(why("2026-11-11")).not.toMatch(/already have a post/);
    // Without its own busy days (older callers), the workspace's days are used.
    const plain = generateWeeklyPlan({ ...weekBase, existingDays: ["2026-11-09"], weekStart: "2026-11-09", postsPerWeek: 1, accounts: [{ id: "a1", platform: "linkedin", formats: ["post"], bestFormat: null }] });
    expect(plain[0]!.why).toMatch(/already have a post this day/);
  });
});

describe("input validation", () => {
  it("requires strong passwords and accepted terms", () => {
    expect(signUpSchema.safeParse({ name: "A B", email: "a@b.co", password: "short", acceptTerms: true }).success).toBe(false);
    expect(signUpSchema.safeParse({ name: "A B", email: "a@b.co", password: "longenough1", acceptTerms: false }).success).toBe(false);
    expect(signUpSchema.safeParse({ name: "A B", email: "A@B.CO ", password: "longenough1", acceptTerms: true }).success).toBe(true);
  });
  it("rejects malformed hashtags", () => {
    expect(contentSchema.safeParse({ hashtags: ["ok_tag", "bad tag"] }).success).toBe(false);
    expect(contentSchema.safeParse({ hashtags: ["#ok", "चाय"] }).success).toBe(true);
  });
});
