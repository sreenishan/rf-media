import "server-only";
import { db } from "@/lib/db";
import { notify } from "@/lib/activity";
import { formatInZone } from "@/lib/time";
import { HORIZON_DAYS, occurrences, type Recurrence } from "@/lib/recurrence";

/**
 * Creates draft copies of recurring posts for occurrences in the next 14 days. Copies are drafts with
 * a planned date: they show on the calendar for review and are only published once someone
 * schedules them. Safe to run often: there's one copy per post per occurrence (unique index).
 */
export async function runRecurringPosts(now = new Date(), opts: { sourceId?: string } = {}) {
  const to = new Date(now.getTime() + HORIZON_DAYS * 86400_000);
  const sources = await db.contentItem.findMany({
    where: { ...(opts.sourceId && { id: opts.sourceId }), recurrence: { in: ["weekly", "monthly"] }, scheduledAt: { not: null }, status: { not: "cancelled" }, recurrenceSourceId: null },
    include: { workspace: { select: { timezone: true } } },
  });
  let created = 0;
  for (const src of sources) {
    const due = occurrences(src.scheduledAt!, src.recurrence as Recurrence, { from: now, to, until: src.recurrenceUntil, timeZone: src.workspace.timezone });
    if (!due.length) continue;
    const existing = new Set(
      (await db.contentItem.findMany({ where: { recurrenceSourceId: src.id, recurrenceOccurrence: { in: due } }, select: { recurrenceOccurrence: true } })).map((c) =>
        c.recurrenceOccurrence!.getTime(),
      ),
    );
    for (const at of due) {
      if (existing.has(at.getTime())) continue;
      try {
        const copy = await db.contentItem.create({
          data: {
            workspaceId: src.workspaceId,
            createdById: src.createdById,
            socialAccountId: src.socialAccountId,
            campaignId: src.campaignId,
            contentPillarId: src.contentPillarId,
            title: src.title,
            goal: src.goal,
            format: src.format,
            hook: src.hook,
            caption: src.caption,
            script: src.script,
            cta: src.cta,
            hashtags: src.hashtags,
            altText: src.altText,
            mediaAssetIds: src.mediaAssetIds,
            reviewFlags: src.reviewFlags,
            aiAssisted: src.aiAssisted,
            status: "draft",
            scheduledAt: at,
            recurrenceSourceId: src.id,
            recurrenceOccurrence: at,
          },
        });
        await db.contentActivity.create({ data: { contentItemId: copy.id, actorUserId: null, action: "created", note: "Created from a recurring post. Review it, then schedule." } });
        await notify(
          src.workspaceId,
          { userIds: [src.createdById] },
          {
            type: "recurring_post",
            title: `Recurring post ready to review: ${src.title || "Untitled post"}`,
            body: `A copy is planned for ${formatInZone(at, src.workspace.timezone, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}. It's a draft until you schedule it.`,
            link: `/app/studio/${copy.id}`,
          },
        );
        created++;
      } catch (err) {
        // Another run created this occurrence first (unique index); nothing to do.
        if (!(err instanceof Error && /Unique constraint/i.test(err.message))) throw err;
      }
    }
  }
  return { recurringDraftsCreated: created };
}
