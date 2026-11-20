import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { claimDueJobs, enqueue } from "@/lib/jobs/queue";
import { ownJobs } from "@/lib/jobs/runner";

describe("a person's own request runs only their workspace's jobs", () => {
  it("claims due jobs of that workspace and type, never another workspace's backlog", async () => {
    const u = await db.user.create({ data: { email: `ownjobs${Date.now()}@example.test`, name: "Owner", passwordHash: "x" } });
    const mine = await db.workspace.create({ data: { name: "Mine", ownerUserId: u.id } });
    const theirs = await db.workspace.create({ data: { name: "Theirs", ownerUserId: u.id } });
    const past = new Date(Date.now() - 3600_000);
    const tag = Date.now();
    // Theirs is older, so a plain "oldest first" claim would take it.
    const other = await enqueue("sync_account", `own-other-${tag}`, { socialAccountId: "x" }, { workspaceId: theirs.id, runAt: new Date(past.getTime() - 60_000) });
    const own = await enqueue("sync_account", `own-mine-${tag}`, { socialAccountId: "y" }, { workspaceId: mine.id, runAt: past });
    const ownWebhook = await enqueue("deliver_webhook", `own-hook-${tag}`, { deliveryId: "z" }, { workspaceId: mine.id, runAt: past });

    const claimed = await claimDueJobs(`test-${tag}`, 10, ownJobs(mine.id, "sync_account"));
    expect(claimed.map((j) => j.id)).toEqual([own.id]);
    expect((await db.job.findUniqueOrThrow({ where: { id: other.id } })).status).toBe("queued");
    expect((await db.job.findUniqueOrThrow({ where: { id: ownWebhook.id } })).status).toBe("queued");
    await db.job.deleteMany({ where: { id: { in: [other.id, own.id, ownWebhook.id] } } });
  });
});
