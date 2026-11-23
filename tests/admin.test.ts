import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { isSuperAdmin, parseAdminEmails, SCHEDULER_GRACE_MINUTES, SCHEDULER_INTERVAL_MINUTES, schedulerHealth } from "@/lib/admin";
import { enqueue } from "@/lib/jobs/queue";
import { adminOverview } from "@/lib/admin-data";

describe("super-admin access", () => {
  const list = parseAdminEmails(" Ops@RFMedia.in, founder@rfmedia.in  , not-an-email,, ops@rfmedia.in");

  it("parses a clean, de-duplicated, lower-case allowlist", () => {
    expect(list).toEqual(["ops@rfmedia.in", "founder@rfmedia.in"]);
    expect(parseAdminEmails("")).toEqual([]);
  });

  it("allows only verified accounts on the list", () => {
    expect(isSuperAdmin({ email: "OPS@rfmedia.in", emailVerifiedAt: new Date() }, list)).toBe(true);
    expect(isSuperAdmin({ email: "ops@rfmedia.in", emailVerifiedAt: null }, list)).toBe(false);
    expect(isSuperAdmin({ email: "someone@else.in", emailVerifiedAt: new Date() }, list)).toBe(false);
    expect(isSuperAdmin(null, list)).toBe(false);
  });

  it("allows nobody when the list is empty", () => {
    expect(isSuperAdmin({ email: "ops@rfmedia.in", emailVerifiedAt: new Date() }, [])).toBe(false);
  });
});

describe("admin overview (database)", () => {
  let name: string;
  beforeAll(async () => {
    const stamp = Date.now();
    name = `Admin Probe ${stamp}`;
    const owner = await db.user.create({ data: { email: `probe-${stamp}@admin.test`, name: "Probe", passwordHash: "x", emailVerifiedAt: new Date() } });
    const ws = await db.workspace.create({ data: { name, ownerUserId: owner.id } });
    await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: owner.id, role: "owner" } });
    const now = new Date();
    await db.subscription.create({ data: { workspaceId: ws.id, planId: "growth", status: "trialing", currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + 14 * 86400_000) } });
    await db.usageEvent.createMany({ data: [{ workspaceId: ws.id, eventType: "ai_generation", quantity: 3 }, { workspaceId: ws.id, eventType: "ai_generation", quantity: 2 }] });
    await db.contentItem.create({ data: { workspaceId: ws.id, createdById: owner.id, title: "Broken", status: "failed" } });
  });

  it("lists a workspace with its owner, plan and usage, and finds it by search", async () => {
    const data = await adminOverview({ q: name });
    expect(data.workspaces).toHaveLength(1);
    const w = data.workspaces[0]!;
    expect(w.ownerEmail).toMatch(/^probe-\d+@admin\.test$/);
    expect(w.plan).toBe("Growth");
    expect(w.status).toBe("trialing");
    expect(w.members).toBe(1);
    expect(w.aiThisMonth).toBe(5);
    expect(w.failedPosts).toBe(1);
    expect(data.totals.users).toBeGreaterThan(0);
  });
});

describe("scheduler health on the admin dashboard", () => {
  it("counts a 15-minute schedule as healthy, with slack for a late call", () => {
    expect(SCHEDULER_INTERVAL_MINUTES).toBe(15);
    expect(schedulerHealth(null)).toBe("never");
    expect(schedulerHealth(0)).toBe("healthy");
    expect(schedulerHealth(15)).toBe("healthy");
    expect(schedulerHealth(SCHEDULER_GRACE_MINUTES)).toBe("healthy");
    expect(schedulerHealth(SCHEDULER_GRACE_MINUTES + 1)).toBe("silent");
  });

  it("only calls a due job overdue once it has waited longer than an interval plus slack", async () => {
    const now = new Date();
    const before = (await adminOverview({}, now)).jobs.overdue;
    const stamp = Date.now();
    const onTime = await enqueue("sync_account", `admin-overdue-ok-${stamp}`, { socialAccountId: "x" }, { runAt: new Date(now.getTime() - 15 * 60_000) });
    const late = await enqueue("sync_account", `admin-overdue-late-${stamp}`, { socialAccountId: "y" }, { runAt: new Date(now.getTime() - 25 * 60_000) });
    const after = (await adminOverview({}, now)).jobs.overdue;
    expect(after - before).toBe(1);
    await db.job.deleteMany({ where: { id: { in: [onTime.id, late.id] } } });
  });
});
