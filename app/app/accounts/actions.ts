"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { platformSchema, timeZoneSchema } from "@/lib/validation";
import { logAudit } from "@/lib/activity";
import { enqueue } from "@/lib/jobs/queue";
import { ownJobs, runDueJobs } from "@/lib/jobs/runner";
import { getEntitlements } from "@/lib/billing/entitlements";
import { platformAccessNote, revokeAccountAccess } from "@/lib/integrations/revoke";

async function assertAccountLimit(workspaceId: string) {
  const ent = await getEntitlements(workspaceId);
  const count = await db.socialAccount.count({ where: { workspaceId, connectionStatus: { not: "disconnected" } } });
  if (count >= ent.plan.limits.accounts) throw new UserError(`Your ${ent.plan.name} plan includes ${ent.plan.limits.accounts} accounts. Upgrade to connect more.`);
}

const idSchema = z.object({ id: z.string().uuid() });

export const syncAccount = workspaceAction("accounts.manage", idSchema, async ({ id }, ctx) => {
  const account = await db.socialAccount.findFirst({ where: { id, workspaceId: ctx.workspace.id } });
  if (!account) throw new UserError("Account not found.");
  // Sync runs through the durable job queue; idempotency key buckets requests per minute.
  await enqueue("sync_account", `sync:${id}:${Math.floor(Date.now() / 60_000)}`, { socialAccountId: id }, { workspaceId: ctx.workspace.id, maxAttempts: 3 });
  const results = await runDueJobs(5, ownJobs(ctx.workspace.id, "sync_account"));
  revalidatePath("/app", "layout");
  const done = results.some((r) => r.type === "sync_account" && !["deferred", "retrying", "failed"].includes(r.outcome) && !r.outcome.startsWith("skipped"));
  return { ok: true, message: done ? "Sync complete." : "Sync started. New numbers appear in a minute or two." };
});

/** Disconnect: deletes stored tokens immediately. Historical metrics are kept unless `purge` is set. */
export const disconnectAccount = workspaceAction(
  "accounts.manage",
  z.object({ id: z.string().uuid(), purge: z.boolean().default(false) }),
  async ({ id, purge }, ctx) => {
    const account = await db.socialAccount.findFirst({ where: { id, workspaceId: ctx.workspace.id } });
    if (!account) throw new UserError("Account not found.");
    // Withdraw access on the platform's side too where that ends only this connection (LinkedIn). Meta's
    // revoke would end it for every workspace using the same login, so the message says where to do that instead.
    // Best-effort; the tokens are deleted below either way.
    const revoke = await revokeAccountAccess(account);
    if (purge || account.isDemo) {
      await db.socialAccount.delete({ where: { id } });
    } else {
      await db.socialAccount.update({
        where: { id },
        data: { connectionStatus: "disconnected", encryptedAccessToken: null, encryptedRefreshToken: null, tokenExpiresAt: null, grantedScopes: "[]" },
      });
    }
    // Pending publishes for this account can't proceed.
    await db.contentItem.updateMany({
      where: { workspaceId: ctx.workspace.id, socialAccountId: id, status: { in: ["scheduled", "publishing"] } },
      data: { status: "approved", lastError: "Account disconnected — reschedule after reconnecting." },
    });
    await logAudit(ctx.workspace.id, ctx.user.id, "social_account.disconnected", "social_account", id, { platform: account.platform, purged: purge, revoke });
    revalidatePath("/app", "layout");
    const done = purge ? "Account and its data deleted." : "Account disconnected and tokens deleted.";
    return { ok: true, message: [done, platformAccessNote(account.platform, revoke)].filter(Boolean).join(" ") };
  },
);

/**
 * Sets an account's own time zone, for an audience outside the workspace's zone, or clears it (null) so
 * the account follows the workspace's zone again. A zone picked explicitly is kept even when it equals
 * the workspace's today, so the account stays on it if the workspace's zone changes later. Posts already
 * scheduled keep their moment; recurrences, plans and new times for this account use the new zone.
 */
export const updateAccountTimezone = workspaceAction(
  "accounts.manage",
  z.object({ id: z.string().uuid(), timezone: timeZoneSchema.nullable() }),
  async ({ id, timezone }, ctx) => {
    const account = await db.socialAccount.findFirst({ where: { id, workspaceId: ctx.workspace.id }, select: { displayName: true, timezone: true } });
    if (!account) throw new UserError("Account not found.");
    const message = timezone
      ? `${account.displayName} now uses ${timezone} time. Posts already scheduled still go out at the same moment.`
      : `${account.displayName} now follows the workspace's time zone (${ctx.workspace.timezone}).`;
    if (account.timezone === timezone) return { ok: true, message };
    await db.socialAccount.update({ where: { id }, data: { timezone } });
    await logAudit(ctx.workspace.id, ctx.user.id, "social_account.timezone_changed", "social_account", id, { from: account.timezone, to: timezone, workspaceTimezone: ctx.workspace.timezone });
    // Studio, the calendar and every list read the account's zone, so the whole app is refreshed.
    revalidatePath("/app", "layout");
    return { ok: true, message };
  },
);
