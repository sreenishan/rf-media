import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { enqueue } from "@/lib/jobs/queue";
import { runDueJobsOpportunistically, shouldRunOpportunistically } from "@/lib/jobs/opportunistic";

describe("background publishing during app use", () => {
  it("runs at most once a minute", () => {
    expect(shouldRunOpportunistically(120_000, 0)).toBe(true);
    expect(shouldRunOpportunistically(60_000, 30_000)).toBe(false);
    expect(shouldRunOpportunistically(90_000, 30_000)).toBe(true);
  });

  let itemId: string;
  beforeAll(async () => {
    const stamp = Date.now();
    const user = await db.user.create({ data: { email: `opp-${stamp}@jobs.test`, name: "Tester", passwordHash: "x", emailVerifiedAt: new Date() } });
    const ws = await db.workspace.create({ data: { name: "Opportunistic WS", ownerUserId: user.id } });
    await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: user.id, role: "owner" } });
    const acc = await db.socialAccount.create({ data: { workspaceId: ws.id, platform: "linkedin", platformAccountId: `opp-${stamp}`, username: "opp", displayName: "Opp", isDemo: true } });
    // A post that was due an hour ago and is still waiting (as on staging, where the cron runs daily).
    const due = new Date(Date.now() - 3600_000);
    const item = await db.contentItem.create({
      data: { workspaceId: ws.id, createdById: user.id, socialAccountId: acc.id, title: "Overdue", caption: "Hello", format: "post", status: "scheduled", scheduledAt: due },
    });
    itemId = item.id;
    await enqueue("publish_content", `publish:${item.id}:${due.toISOString()}`, { contentId: item.id, scheduledAt: due.toISOString() }, { runAt: due, workspaceId: ws.id });
  });

  it("publishes an overdue post once, and skips a second call within the minute", async () => {
    const now = Date.now() + 10 * 60_000; // well past any earlier call in this process
    const first = await runDueJobsOpportunistically(now);
    expect(first.ran).toBe(true);
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: itemId } });
    expect(after.status).toBe("published");

    const second = await runDueJobsOpportunistically(now + 5_000);
    expect(second.ran).toBe(false);
    expect(await db.publishAttempt.count({ where: { contentItemId: itemId } })).toBe(1);
  });
});
