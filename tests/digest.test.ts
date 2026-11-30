import { beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { sendWeeklyDigests, unsubscribeUrl } from "@/lib/digest/send";

/**
 * Integration tests (SQLite): who gets the weekly digest, and that it's sent at most once a week.
 * No email provider is configured in tests, so messages land in the email outbox.
 * A digest goes out on the workspace's own Monday (tests/results-timezone.test.ts covers the zones),
 * so runs here are given a Monday: 30 Nov 2026, morning in India and midday in London.
 */
const MONDAY = new Date("2026-11-30T03:00:00Z");
const MONDAY_NOON = new Date("2026-11-30T12:00:00Z");
const stamp = Date.now();
const email = (who: string) => `${who}-${stamp}@digest.test`;
let workspaceId: string;

async function member(who: string, opts: { verified?: boolean; digest?: boolean } = {}) {
  const user = await db.user.create({
    data: { email: email(who), name: `${who} Tester`, passwordHash: "x", emailVerifiedAt: opts.verified === false ? null : new Date() },
  });
  return db.workspaceMember.create({ data: { workspaceId, userId: user.id, role: "editor", weeklyDigest: opts.digest ?? true } });
}

const outboxFor = (who: string) => db.emailOutbox.findMany({ where: { to: email(who) } });

beforeAll(async () => {
  const owner = await db.user.create({ data: { email: email("owner"), name: "Owner Tester", passwordHash: "x", emailVerifiedAt: new Date() } });
  const ws = await db.workspace.create({ data: { name: "Digest Bakery", ownerUserId: owner.id } });
  workspaceId = ws.id;
  await db.workspaceMember.create({ data: { workspaceId, userId: owner.id, role: "owner" } });
  const now = new Date();
  await db.subscription.create({
    data: { workspaceId, planId: "growth", status: "trialing", currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + 14 * 86400_000) },
  });
  await db.socialAccount.create({ data: { workspaceId, platform: "linkedin", platformAccountId: `digest-${stamp}`, username: "digest", displayName: "Digest", isDemo: true } });
});

describe("weekly digest sending", () => {
  it("sends once to opted-in, verified members and never twice in the same week", async () => {
    await member("optedin");
    await member("optedout", { digest: false });
    await member("unverified", { verified: false });

    const now = MONDAY;
    await sendWeeklyDigests(now);
    const mails = await outboxFor("optedin");
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toMatch(/^Digest Bakery: your week on social/);
    expect(mails[0]!.text).toContain("GROWTH ADVISOR");
    expect(mails[0]!.text).toContain("/unsubscribe?m=");
    expect(await outboxFor("owner")).toHaveLength(1);
    expect(await outboxFor("optedout")).toHaveLength(0);
    expect(await outboxFor("unverified")).toHaveLength(0);

    // A retry the same day, the next day's run, or one two days later, sends nothing new.
    await sendWeeklyDigests(now);
    await sendWeeklyDigests(new Date(now.getTime() + 86400_000));
    await sendWeeklyDigests(new Date(now.getTime() + 2 * 86400_000));
    expect(await outboxFor("optedin")).toHaveLength(1);

    // A week later it goes out again.
    await sendWeeklyDigests(new Date(now.getTime() + 7 * 86400_000));
    expect(await outboxFor("optedin")).toHaveLength(2);
  });

  it("puts a signed unsubscribe link in each email", async () => {
    const m = await member("linkcheck");
    const url = new URL(unsubscribeUrl(m.id));
    expect(url.pathname).toBe("/unsubscribe");
    expect(url.searchParams.get("m")).toBe(m.id);
    expect(url.searchParams.get("t")).toMatch(/^[\w-]{32}$/);
  });

  it("skips workspaces whose plan has lapsed", async () => {
    const owner = await db.user.create({ data: { email: email("lapsed"), name: "Lapsed Tester", passwordHash: "x", emailVerifiedAt: new Date() } });
    const ws = await db.workspace.create({ data: { name: "Lapsed Shop", ownerUserId: owner.id } });
    await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: owner.id, role: "owner" } });
    const past = new Date(Date.now() - 86400_000);
    await db.subscription.create({ data: { workspaceId: ws.id, planId: "growth", status: "trialing", currentPeriodStart: past, currentPeriodEnd: past } });
    await db.socialAccount.create({ data: { workspaceId: ws.id, platform: "linkedin", platformAccountId: `lapsed-${stamp}`, username: "l", displayName: "L", isDemo: true } });
    await sendWeeklyDigests(MONDAY);
    expect(await outboxFor("lapsed")).toHaveLength(0);
  });

  it("builds each workspace's digest on its own, so one that fails doesn't stop the others", async () => {
    /** A workspace in `timeZone` with a plan, an account and an opted-in owner called `who`. */
    async function shop(who: string, timeZone: string) {
      const owner = await db.user.create({ data: { email: email(who), name: `${who} Tester`, passwordHash: "x", emailVerifiedAt: new Date() } });
      const ws = await db.workspace.create({ data: { name: `${who} shop`, ownerUserId: owner.id, timezone: timeZone } });
      await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: owner.id, role: "owner" } });
      const now = new Date();
      await db.subscription.create({ data: { workspaceId: ws.id, planId: "growth", status: "trialing", currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + 14 * 86400_000) } });
      await db.socialAccount.create({ data: { workspaceId: ws.id, platform: "linkedin", platformAccountId: `${who}-${stamp}`, username: who, displayName: who, isDemo: true } });
      return ws;
    }
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    // A stored zone Intl can't read (free text saved before zones were checked could be), and a London workspace.
    const bad = await shop("badzone", "Not/AZone");
    await shop("goodzone", "Europe/London");
    try {
      const summary = await sendWeeklyDigests(MONDAY_NOON);
      expect(await outboxFor("goodzone")).toHaveLength(1);
      expect(await outboxFor("badzone")).toHaveLength(0);
      expect(summary.failed).toBeGreaterThanOrEqual(1);
      expect(errors).toHaveBeenCalledWith("[digest] couldn't build the digest", bad.id, expect.stringMatching(/time zone/i));
      // Not marked as sent, so the next run tries again.
      expect((await db.workspaceMember.findFirstOrThrow({ where: { workspaceId: bad.id } })).lastDigestSentAt).toBeNull();
    } finally {
      errors.mockRestore();
      await db.workspace.delete({ where: { id: bad.id } });
    }
  });
});
