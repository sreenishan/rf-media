import { beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { toJson } from "@/lib/json";
import { automationJobKey } from "@/lib/plan-automation";
import { finishAutomatically } from "@/app/app/content/actions";

const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("@/lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace")>()),
  authorize: async () => session.ctx,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

describe("finishing a plan draft automatically", () => {
  let workspaceId: string;
  let userId: string;
  let planId: string;

  beforeAll(async () => {
    const user = await db.user.create({ data: { email: `finish${Date.now()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
    userId = user.id;
    const ws = await db.workspace.create({ data: { name: "Finish WS", ownerUserId: user.id, automationMode: "automatic" } });
    workspaceId = ws.id;
    await db.workspaceMember.create({ data: { workspaceId, userId, role: "owner" } });
    planId = (await db.contentPlan.create({ data: { workspaceId, createdById: userId, name: "Plan", startDate: "2026-12-01", days: 7, postsPerDay: 1, settings: toJson({}) } })).id;
    session.ctx = { user, workspace: ws, role: "owner", memberships: [], can: () => true };
  });

  const post = (data: Record<string, unknown> = {}) =>
    db.contentItem.create({ data: { workspaceId, createdById: userId, contentPlanId: planId, title: "T", caption: "Our sourdough is baked by hand.", format: "reel", status: "draft", ...data } });

  it("queues the automatic finish for a plan draft, again when asked again", async () => {
    const item = await post();
    expect(await finishAutomatically({ id: item.id })).toMatchObject({ ok: true });
    const job = await db.job.findUniqueOrThrow({ where: { idempotencyKey: automationJobKey(item.id) } });
    expect(job).toMatchObject({ type: "automate_plan_post", status: "queued" });
    await db.job.update({ where: { id: job.id }, data: { status: "succeeded" } });
    expect(await finishAutomatically({ id: item.id })).toMatchObject({ ok: true });
    expect((await db.job.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("queued");
    await db.job.delete({ where: { id: job.id } });
  });

  it("refuses posts outside a plan, posts that aren't drafts, and workspaces not in fully automatic mode", async () => {
    expect(await finishAutomatically({ id: (await post({ contentPlanId: null })).id })).toMatchObject({ ok: false });
    expect(await finishAutomatically({ id: (await post({ status: "scheduled" })).id })).toMatchObject({ ok: false });
    (session.ctx as { workspace: { automationMode: string } }).workspace.automationMode = "approval";
    expect(await finishAutomatically({ id: (await post()).id })).toMatchObject({ ok: false });
    (session.ctx as { workspace: { automationMode: string } }).workspace.automationMode = "automatic";
  });
});
