import { describe, expect, it } from "vitest";
import { repurposeFormat, repurposeTitle, repurposeTopic } from "@/lib/repurpose";
import { flagUnsupportedClaims, isRetryableModelSlip } from "@/lib/ai/generate";
import { generateSchema } from "@/lib/validation";

describe("content repurposing", () => {
  it("picks each platform's main format: text where possible, short video on video platforms", () => {
    expect(repurposeFormat("linkedin")).toBe("post");
    expect(repurposeFormat("instagram")).toBe("post");
    expect(repurposeFormat("youtube")).toBe("short");
    expect(repurposeFormat("pinterest")).toBe("pin");
  });

  it("titles drafts from the first line, cut at a word", () => {
    expect(repurposeTitle("# Five ways to keep bread fresh\n\nBread goes stale because…")).toBe("Repurposed: Five ways to keep bread fresh");
    expect(repurposeTitle("Millet is a family of small-seeded grasses that has been grown in India for thousands of years. It is rich in fibre.")).toBe(
      "Repurposed: Millet is a family of small-seeded grasses that has been…",
    );
  });

  it("uses the angle when given", () => {
    expect(repurposeTopic("", "linkedin")).toBe("Turn the most useful point in the source below into a LinkedIn post");
    expect(repurposeTopic("Three tips for busy parents", "instagram")).toBe("Three tips for busy parents (repurposed for Instagram from the source below)");
  });

  it("accepts source material in the generation input", () => {
    const parsed = generateSchema.parse({ platform: "linkedin", format: "post", goal: "engagement", topic: "x".repeat(10), tone: "friendly", language: "English", source: "Our millet is locally sourced." });
    expect(parsed.source).toBe("Our millet is locally sourced.");
  });

  it("treats facts from the source as given, and still flags ones that aren't", () => {
    const draft = { hook: "", caption: "Made with locally sourced millet. Limited batches!", script: "", cta: "", hashtags: [], altText: "", rationale: "", platformNotes: "", reviewFlags: [] };
    const flags = flagUnsupportedClaims(draft, "<source>\nOur millet is locally sourced from Salem farms.\n</source>").reviewFlags.join("\n");
    expect(flags).not.toMatch(/locally sourced/);
    expect(flags).toMatch(/limited batches/i);
  });

  it("retries the model's invalid-JSON slips but not real bad requests", () => {
    expect(isRetryableModelSlip('{"error":{"message":"Failed to generate JSON. Please adjust your prompt.","code":"json_validate_failed"}}')).toBe(true);
    expect(isRetryableModelSlip('{"error":{"message":"Invalid API Key","code":"invalid_api_key"}}')).toBe(false);
  });
});
