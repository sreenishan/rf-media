import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { buildAssistantPrompt, renderFacts, resolveSources, unsupportedNumbers, type FactBlock } from "@/lib/assistant";
import { gatherFacts } from "@/lib/assistant-facts";
import { can } from "@/lib/permissions";
import type { WorkspaceContext } from "@/lib/workspace";

const blocks: FactBlock[] = [
  { id: "F1", title: "Results, last 30 days vs the 30 days before", href: "/app/analytics", lines: ["Reach: 66,815, up 4.4%.", "Engagement rate: 7.5%, up 0.2 percentage points.", "Posts published: 62 (previous period 66)."] },
  { id: "F2", title: "Best times to post", href: "/app/best-time", lines: ["Best: Thu 9 am–12 pm, 1.32× typical engagement from 4 posts (low confidence)."] },
];
const facts = renderFacts(blocks);

describe("assistant answers", () => {
  it("accepts numbers that match the data, including rounding and compact forms", () => {
    expect(unsupportedNumbers("Reach was 66,815 (about 66.8K), engagement 7.5%, across 62 posts.", facts)).toEqual([]);
    expect(unsupportedNumbers("Posting on Thursday got 1.32× typical engagement.", facts)).toEqual([]);
  });

  it("flags numbers that aren't in the data", () => {
    expect(unsupportedNumbers("Reach grew to 90,000, beating the industry average of 3.2%.", facts)).toEqual(["90,000", "3.2%"]);
    expect(unsupportedNumbers("You should get 25% more followers.", facts)).toEqual(["25%"]);
  });

  it("ignores small counts and years", () => {
    expect(unsupportedNumbers("Try 3 posts this week, like you did in 2026.", facts)).toEqual([]);
  });

  it("allows numbers the user wrote in their question", () => {
    expect(unsupportedNumbers("With a ₹5,000 budget, focus on your best window.", facts, "I have ₹5,000 to spend")).toEqual([]);
  });

  it("turns cited ids into links, dropping unknown or duplicate ids", () => {
    expect(resolveSources(["F2", "[f1]", "F9", "F2"], blocks)).toEqual([
      { id: "F2", title: "Best times to post", href: "/app/best-time" },
      { id: "F1", title: "Results, last 30 days vs the 30 days before", href: "/app/analytics" },
    ]);
  });

  it("builds a prompt with the facts, recent conversation and the question", () => {
    const p = buildAssistantPrompt("What about last week?", Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `turn ${i}` })), blocks);
    expect(p).toContain("[F1] Results, last 30 days");
    expect(p).not.toContain("turn 3");
    expect(p).toContain("turn 9");
    expect(p.trim().endsWith("What about last week?\n</question>")).toBe(true);
  });
});

describe("assistant facts (database)", () => {
  let base: Omit<WorkspaceContext, "role" | "can">;

  beforeAll(async () => {
    const stamp = Date.now();
    const user = await db.user.create({ data: { email: `assist-${stamp}@assistant.test`, name: "Asha", passwordHash: "x", emailVerifiedAt: new Date() } });
    const ws = await db.workspace.create({ data: { name: "Assist Bakery", ownerUserId: user.id } });
    const now = new Date();
    await db.subscription.create({ data: { workspaceId: ws.id, planId: "agency", status: "active", currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + 30 * 86400_000) } });
    await db.lead.create({ data: { workspaceId: ws.id, name: "Ravi", status: "won", valueAmount: 2500 } });
    base = { user: user as never, workspace: ws, memberships: [] };
  });

  const ctxAs = (role: string) => ({ ...base, role, can: (p: Parameters<typeof can>[1]) => can(role, p) }) as WorkspaceContext;

  it("includes leads and revenue for roles that manage revenue", async () => {
    const f = await gatherFacts(ctxAs("owner"));
    const leads = f.find((b) => b.title.startsWith("Leads and revenue"));
    expect(leads?.lines[0]).toMatch(/Won: 1, worth ₹2,500/);
    expect(f.map((b) => b.id)).toEqual(f.map((_, i) => `F${i + 1}`));
  });

  it("leaves revenue out for roles that can't see it, and says when there's no data", async () => {
    const f = await gatherFacts(ctxAs("client"));
    expect(f.some((b) => b.title.startsWith("Leads and revenue"))).toBe(false);
    expect(f.find((b) => b.title === "Connected accounts")?.lines[0]).toMatch(/No social accounts are connected/);
  });
});
