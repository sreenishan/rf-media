import { describe, expect, it } from "vitest";
import { cleanColor, cleanLogoUrl, resolveReportBranding } from "@/lib/report-branding";
import { PLANS, featureEnabled } from "@/lib/billing/plans";

const stored = { reportBrandName: "  Pixel Studio ", reportBrandColor: "#0EA5E9", reportLogoUrl: "https://cdn.pixel.test/logo.png", reportHideCredit: true };

describe("white-label report branding", () => {
  it("uses the agency's name, colour and logo, and hides the credit on a white-label plan", () => {
    expect(resolveReportBranding(stored, true)).toEqual({ name: "Pixel Studio", color: "#0ea5e9", logoUrl: "https://cdn.pixel.test/logo.png", showPlatformCredit: false });
  });

  it("keeps the RF Media credit when the plan doesn't include white-labelling", () => {
    expect(resolveReportBranding(stored, false).showPlatformCredit).toBe(true);
  });

  it("shows nothing extra when branding isn't set", () => {
    expect(resolveReportBranding({ reportBrandName: "", reportBrandColor: "", reportLogoUrl: "", reportHideCredit: false }, true)).toEqual({
      name: null, color: null, logoUrl: null, showPlatformCredit: true,
    });
  });

  it("accepts only six-digit hex colours", () => {
    expect(cleanColor("#4F46E5")).toBe("#4f46e5");
    expect(cleanColor("red")).toBeNull();
    expect(cleanColor("#fff")).toBeNull();
    expect(cleanColor("#4f46e5; background:url(x)")).toBeNull();
  });

  it("accepts only https image links", () => {
    expect(cleanLogoUrl("https://example.com/logo.svg")).toBe("https://example.com/logo.svg");
    expect(cleanLogoUrl("http://example.com/logo.png")).toBeNull();
    expect(cleanLogoUrl("javascript:alert(1)")).toBeNull();
    expect(cleanLogoUrl("data:image/png;base64,AAAA")).toBeNull();
    expect(cleanLogoUrl("https://user:pass@example.com/logo.png")).toBeNull();
    expect(cleanLogoUrl("not a url")).toBeNull();
    expect(cleanLogoUrl(`https://example.com/${"a".repeat(600)}`)).toBeNull();
  });

  it("is an Agency feature, also open during the trial", () => {
    expect(featureEnabled(PLANS.agency, "white_label", { trialing: false, readOnly: false })).toBe(true);
    expect(featureEnabled(PLANS.growth, "white_label", { trialing: false, readOnly: false })).toBe(false);
    expect(featureEnabled(PLANS.growth, "white_label", { trialing: true, readOnly: false })).toBe(true);
  });
});
