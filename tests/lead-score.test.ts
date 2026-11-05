import { describe, expect, it } from "vitest";
import { scoreLead, scoringContext, type ClosedLead, type LeadForScore } from "@/lib/lead-score";

const now = new Date("2026-11-05T06:00:00Z");
const DAY = 86400_000;
const label = (s: string) => ({ instagram: "Instagram", whatsapp: "WhatsApp", manual: "Manual" })[s] ?? s;

// History: Instagram closes 6/8 (75%), WhatsApp 1/6 (17%), overall 7/14 (50%). Typical won deal ₹2,000.
const history: ClosedLead[] = [
  ...Array.from({ length: 6 }, (_, i) => ({ id: `iw${i}`, source: "instagram", campaignId: i === 0 ? "diwali" : null, status: "won", valueAmount: 2000 })),
  ...Array.from({ length: 2 }, (_, i) => ({ id: `il${i}`, source: "instagram", campaignId: null, status: "lost", valueAmount: null })),
  { id: "ww0", source: "whatsapp", campaignId: null, status: "won", valueAmount: 1500 },
  ...Array.from({ length: 5 }, (_, i) => ({ id: `wl${i}`, source: "whatsapp", campaignId: null, status: "lost", valueAmount: null })),
];
const ctx = scoringContext(history);
const lead = (over: Partial<LeadForScore>): LeadForScore => ({ id: "x", source: "instagram", campaignId: "diwali", status: "qualified", valueAmount: 2500, updatedAt: new Date(now.getTime() - DAY), ...over });

describe("lead scoring", () => {
  it("gives full marks to a fresh, qualified, high-value lead from a winning source and campaign", () => {
    const s = scoreLead(lead({}), ctx, label, now)!;
    expect(s.score).toBe(100);
    expect(s.band).toBe("hot");
    expect(s.parts.find((p) => p.label === "Source")!.reason).toBe("Instagram leads close 75% of the time vs 50% overall (8 closed).");
  });

  it("explains every lost point for a weak lead", () => {
    const s = scoreLead(lead({ status: "new", source: "whatsapp", campaignId: null, valueAmount: null, updatedAt: new Date(now.getTime() - 20 * DAY) }), ctx, label, now)!;
    expect(s.score).toBe(16); // stage 10 + source 6
    expect(s.band).toBe("cold");
    const reasons = Object.fromEntries(s.parts.map((p) => [p.label, p.reason]));
    expect(reasons.Value).toBe("No expected value entered.");
    expect(reasons.Campaign).toBe("Not linked to a campaign.");
    expect(reasons["Follow-up"]).toBe("No update in 20 days. Follow up soon.");
  });

  it("stays neutral on sources without enough closed leads", () => {
    const s = scoreLead(lead({ source: "manual" }), ctx, label, now)!;
    const src = s.parts.find((p) => p.label === "Source")!;
    expect(src.points).toBe(10);
    expect(src.reason).toMatch(/Not enough closed Manual leads/);
  });

  it("doesn't count a lead's own past win towards its campaign", () => {
    const s = scoreLead(lead({ id: "iw0", status: "contacted" }), ctx, label, now)!;
    expect(s.parts.find((p) => p.label === "Campaign")!.points).toBe(8);
  });

  it("doesn't score won or lost leads", () => {
    expect(scoreLead(lead({ status: "won" }), ctx, label, now)).toBeNull();
    expect(scoreLead(lead({ status: "lost" }), ctx, label, now)).toBeNull();
  });

  it("works for a brand-new workspace with no history", () => {
    const s = scoreLead(lead({}), scoringContext([]), label, now)!;
    expect(s.parts.find((p) => p.label === "Value")!.reason).toBe("Has an expected value.");
    expect(s.score).toBe(35 + 12 + 10 + 8 + 10);
  });
});
