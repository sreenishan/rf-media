import { describe, expect, it } from "vitest";
import { buildUserPrompt, flagUnsupportedClaims, type BrandContext } from "@/lib/ai/generate";
import { voiceCandidates } from "@/lib/voice";
import type { GenerateInput } from "@/lib/validation";

const brand: BrandContext = {
  businessName: "Sunrise Bakery", category: "Bakery", audienceDescription: "", location: "Chennai", productsServices: [], differentiators: "",
  offers: "", ctaPreferences: [], avoidTerms: [], complianceNotes: "", website: "",
  voiceExamples: ["Good morning, Chennai! ☀️ Our limited batch croissants are out of the oven 🥐 DM us to save one.", "Weekend plans? Cake first. 🎂"],
};
const input: GenerateInput = { platform: "instagram", format: "post", goal: "engagement", topic: "New millet bread this Sunday", tone: "friendly", language: "English", length: "medium", cta: "", include: "", exclude: "" };

describe("brand voice examples", () => {
  it("puts the examples in the drafting prompt as style references", () => {
    const prompt = buildUserPrompt(input, brand, null);
    expect(prompt).toContain("<voice_examples>");
    expect(prompt).toContain("--- Example 1\nGood morning, Chennai!");
    expect(prompt).toContain("do not reuse any facts");
  });

  it("leaves them out of the claim check, so facts copied from old posts are still flagged", () => {
    expect(buildUserPrompt(input, brand, null, { forClaimCheck: true })).not.toContain("voice_examples");
    const draft = { hook: "Fresh millet bread this Sunday!", caption: "Limited batch, straight out of the oven.", script: "", cta: "", hashtags: [], altText: "", rationale: "", platformNotes: "", reviewFlags: [] };
    const flags = flagUnsupportedClaims(draft, buildUserPrompt(input, brand, null, { forClaimCheck: true })).reviewFlags.join("\n");
    expect(flags).toMatch(/limited batch/i);
  });

  it("adds nothing when there are no examples", () => {
    expect(buildUserPrompt(input, { ...brand, voiceExamples: [] }, null)).not.toContain("voice_examples");
  });

  it("offers recent, long-enough, unique captions not already chosen", () => {
    const d = (n: number) => new Date(2026, 10, n);
    const out = voiceCandidates(
      [
        { caption: "Too short", date: d(5), platform: "instagram" },
        { caption: "Older caption that is long enough to show a voice", date: d(1), platform: "linkedin" },
        { caption: "Newest caption that is long enough to count here", date: d(4), platform: "instagram" },
        { caption: "Newest caption that is long enough to count here", date: d(3), platform: "facebook" },
        { caption: "Already chosen caption with enough characters", date: d(2), platform: "instagram" },
      ],
      ["Already chosen caption with enough characters"],
    );
    expect(out.map((c) => c.text)).toEqual(["Newest caption that is long enough to count here", "Older caption that is long enough to show a voice"]);
  });

  it("flags superlative quality boasts that the brief doesn't state", () => {
    const draft = { hook: "", caption: "Made with love and the finest grains. Premium, world-class taste!", script: "", cta: "", hashtags: [], altText: "", rationale: "", platformNotes: "", reviewFlags: [] };
    const flags = flagUnsupportedClaims(draft, buildUserPrompt(input, brand, null, { forClaimCheck: true })).reviewFlags.join("\n");
    expect(flags).toMatch(/quality boast: .finest. wasn't in your brief/i);
    // Stated in the brand profile: not flagged.
    const stated = flagUnsupportedClaims(draft, "Differentiators: we use only the finest premium world-class grains").reviewFlags;
    expect(stated.join(" ")).not.toMatch(/quality boast/);
  });
});
