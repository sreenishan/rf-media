"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { platformSchema } from "@/lib/validation";
import { demoAllowed } from "@/lib/env";
import { createDemoAccount } from "@/lib/demo";
import { logAudit } from "@/lib/activity";
import { enqueue } from "@/lib/jobs/queue";
import { runDueJobs } from "@/lib/jobs/runner";
import { getEntitlements } from "@/lib/billing/entitlements";
import { revokeAccountAccess } from "@/lib/integrations/revoke";

async function assertAccountLimit(workspaceId: string) {
  const ent = await getEntitlements(workspaceId);
  const count = await db.socialAccount.count({ where: { workspaceId, connectionStatus: { not: "disconnected" } } });
  if (count >= ent.plan.limits.accounts) throw new UserError(`Your ${ent.plan.name} plan includes ${ent.plan.limits.accounts} accounts. Upgrade to connect more.`);
}

export const connectDemoAccount = workspaceAction("accounts.manage", z.object({ platform: platformSchema }), async ({ platform }, ctx) => {
  if (!demoAllowed) throw new UserError("Demo accounts are not available in production.");
  await assertAccountLimit(ctx.workspace.id);
  const account = await createDemoAccount(ctx.workspace.id, platform);
  await logAudit(ctx.workspace.id, ctx.user.id, "social_account.demo_connected", "social_account", account.id, { platform });
  revalidatePath("/app", "layout");
  return { ok: true, message: "Demo account connected with sample data." };
});

const idSchema = z.object({ id: z.string().uuid() });

export const syncAccount = workspaceAction("accounts.manage", idSchema, async ({ id }, ctx) => {
  const account = await db.socialAccount.findFirst({ where: { id, workspaceId: ctx.workspace.id } });
  if (!account) throw new UserError("Account not found.");
  // Sync runs through the durable job queue; idempotency key buckets requests per minute.
  await enqueue("sync_account", `sync:${id}:${Math.floor(Date.now() / 60_000)}`, { socialAccountId: id }, { workspaceId: ctx.workspace.id, maxAttempts: 3 });
  await runDueJobs(5);
  revalidatePath("/app", "layout");
  return { ok: true, message: "Sync complete." };
});

/** Disconnect: deletes stored tokens immediately. Historical metrics are kept unless `purge` is set. */
export const disconnectAccount = workspaceAction(
  "accounts.manage",
  z.object({ id: z.string().uuid(), purge: z.boolean().default(false) }),
  async ({ id, purge }, ctx) => {
    const account = await db.socialAccount.findFirst({ where: { id, workspaceId: ctx.workspace.id } });
    if (!account) throw new UserError("Account not found.");
    // Withdraw access on the platform's side too (best-effort; tokens are deleted below either way).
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
    const note =
      revoke === "failed" ? ` The platform didn't confirm removing access; you can also remove ${account.platform === "instagram" ? "RF Media in Facebook's Business Integrations settings" : "the app in the platform's settings"}.`
      : revoke === "shared" ? " Access stays granted for the other accounts from the same sign-in until they're disconnected too."
      : "";
    return { ok: true, message: done + note };
  },
);

export const updateAccountTimezone = workspaceAction(
  "accounts.manage",
  z.object({ id: z.string().uuid(), timezone: z.string().min(1).max(64) }),
  async ({ id, timezone }, ctx) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: timezone });
    } catch {
      throw new UserError("Unknown timezone. Use a name like Asia/Kolkata.");
    }
    const res = await db.socialAccount.updateMany({ where: { id, workspaceId: ctx.workspace.id }, data: { timezone } });
    if (!res.count) throw new UserError("Account not found.");
    revalidatePath("/app/accounts");
    return { ok: true, message: "Timezone updated." };
  },
);
