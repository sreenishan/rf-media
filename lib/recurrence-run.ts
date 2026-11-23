import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { notify } from "@/lib/activity";
import { addDaysKey, dayKey, formatWithZone, postZone } from "@/lib/time";
import { HORIZON_DAYS, dateAtNoonUtc, occurrenceDay, occurrences, untilDay, type Recurrence } from "@/lib/recurrence";

const DAY_MS = 86_400_000;
/** How far a copy made for the next or previous date may sit from a moment and still be its copy: clock changes on different dates in two zones shift a moment by up to 2 hours. */
const NEAR_MS = 3 * 3_600_000;

type Source = Prisma.ContentItemGetPayload<{ include: { workspace: { select: { timezone: true } }; socialAccount: { select: { timezone: true } } } }>;
type Copy = { id: string; status: string; scheduledAt: Date | null; recurrenceOccurrence: Date | null; createdAt: Date; updatedAt: Date };

/** A copy's notification text, with its time in the post's zone and the zone named ("Mon, 26 Oct, 9:00 am (GMT)"). */
function copyNotice(at: Date, timeZone: string) {
  const when = formatWithZone(at, timeZone, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  return `A copy is planned for ${when}. It's a draft until you schedule it.`;
}

/**
 * A copy nobody has changed: still a draft and never saved since it was made (this run's own updates
 * keep its updatedAt). Only such a copy follows the series to a new time; a copy someone edited, moved
 * or scheduled keeps what they chose.
 */
function untouched(copy: Copy) {
  return copy.status === "draft" && copy.updatedAt.getTime() === copy.createdAt.getTime();
}

/**
 * Creates draft copies of recurring posts for occurrences in the next 14 days, worked out in each
 * post's zone (postZone). Copies are drafts with a planned date: they show on the calendar for review
 * and are only published once someone schedules them. Safe to run often: there's one copy per post
 * per local date (unique index on the stored date). When the series' time changes (the post was moved,
 * or its zone changed), an untouched copy moves with it instead of a second copy being made.
 */
export async function runRecurringPosts(now = new Date(), opts: { sourceId?: string } = {}) {
  // How far ahead to look is a span of time, not a count of local dates, so fixed 24-hour days are right here.
  const to = new Date(now.getTime() + HORIZON_DAYS * DAY_MS);
  const sources = await db.contentItem.findMany({
    where: { ...(opts.sourceId && { id: opts.sourceId }), recurrence: { in: ["weekly", "monthly"] }, scheduledAt: { not: null }, status: { not: "cancelled" }, recurrenceSourceId: null },
    include: { workspace: { select: { timezone: true } }, socialAccount: { select: { timezone: true } } },
  });
  const tally = { created: 0, moved: 0, failed: 0 };
  for (const src of sources) {
    // One post's problem (say, a stored zone Intl can't read) mustn't stop the other posts' copies.
    try {
      await copiesFor(src, now, to, tally);
    } catch (err) {
      console.error("[recurring] couldn't make copies", src.id, err instanceof Error ? err.message : err);
      tally.failed++;
    }
  }
  return { recurringDraftsCreated: tally.created, recurringDraftsMoved: tally.moved, recurringPostsFailed: tally.failed };
}

async function copiesFor(src: Source, now: Date, to: Date, tally: { created: number; moved: number }) {
  const zone = postZone(src.socialAccount, src.workspace.timezone);
  const due = occurrences(src.scheduledAt!, src.recurrence as Recurrence, { from: now, to, until: src.recurrenceUntil ? untilDay(src.recurrenceUntil) : null, timeZone: zone });
  if (!due.length) return;
  // Copies already made for these dates, and for two dates either side (one moment's local dates in two
  // zones can be up to two days apart). New ones store their date at 12:00 UTC; older ones stored their
  // moment, which lies within a day either side of its date in any zone.
  const copies: Copy[] = await db.contentItem.findMany({
    where: {
      recurrenceSourceId: src.id,
      recurrenceOccurrence: { gte: new Date(`${addDaysKey(due[0]!.day, -2)}T00:00:00.000Z`), lt: new Date(`${addDaysKey(due[due.length - 1]!.day, 3)}T00:00:00.000Z`) },
    },
    select: { id: true, status: true, scheduledAt: true, recurrenceOccurrence: true, createdAt: true, updatedAt: true },
    orderBy: { createdAt: "asc" },
  });
  const dateOf = (c: Copy) => occurrenceDay(c.recurrenceOccurrence!, zone);
  for (const { at, day } of due) {
    const key = dateAtNoonUtc(day);
    const nextTo = [addDaysKey(day, -1), addDaysKey(day, 1)];
    const near = [...nextTo, addDaysKey(day, -2), addDaysKey(day, 2)];
    let matches = copies.filter((c) => dateOf(c) === day);
    if (!matches.length) {
      // A zone change can move the series' dates by a day while its moments stay put (Mon 8:00 pm London is
      // Tue 1:30 am in India), or move by an hour when the two zones change their clocks on different dates.
      // So a copy made for the day before or after is this date's copy when it now falls on this date, sits
      // within a few hours of this moment, or has no time (someone cleared it); and so is any copy at this
      // very moment. The change never makes a second copy. Series dates are at least 7 days apart, so a copy
      // this close can't belong to another date.
      matches = copies.filter((c) => {
        if (c.scheduledAt?.getTime() === at.getTime()) return true;
        if (!nextTo.includes(dateOf(c))) return false;
        return c.scheduledAt === null || Math.abs(c.scheduledAt.getTime() - at.getTime()) <= NEAR_MS || dayKey(c.scheduledAt, zone) === day;
      });
    }
    if (matches.length) {
      // This date has its copy (the one already at the series' time, else the first made): never a second.
      const copy = matches.find((c) => c.scheduledAt?.getTime() === at.getTime()) ?? matches[0]!;
      const move = copy.scheduledAt !== null && copy.scheduledAt.getTime() !== at.getTime() && untouched(copy);
      // It gets this date as its key, so a later zone change can't read it as another date. Not if another
      // copy holds that key, or if it matched only by its moment from further away (someone moved it here
      // from another week: that week keeps its copy).
      const rekey =
        copy.recurrenceOccurrence!.getTime() !== key.getTime() &&
        (dateOf(copy) === day || near.includes(dateOf(copy))) &&
        !copies.some((c) => c.recurrenceOccurrence!.getTime() === key.getTime());
      if (move || rekey) {
        // Only while the copy is still as it was read, so an edit made in the meantime wins.
        const { count } = await db.contentItem.updateMany({
          where: { id: copy.id, updatedAt: copy.updatedAt },
          data: { ...(move && { scheduledAt: at }), ...(rekey && { recurrenceOccurrence: key }), updatedAt: copy.updatedAt },
        });
        // Later dates in this run see the copy as it is now.
        if (count && move) copy.scheduledAt = at;
        if (count && rekey) copy.recurrenceOccurrence = key;
        if (move && count) {
          // Recorded like the late-post safeguard's moves: an edit by the system, with the new time.
          await db.contentActivity.create({
            data: { contentItemId: copy.id, actorUserId: null, action: "edited", note: `Moved to ${formatWithZone(at, zone)} to follow the recurring post.` },
          });
          // Its notification gives the time the copy has now.
          await db.notification.updateMany({ where: { workspaceId: src.workspaceId, type: "recurring_post", link: `/app/studio/${copy.id}` }, data: { body: copyNotice(at, zone) } });
          tally.moved++;
        }
      }
      continue;
    }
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
          recurrenceOccurrence: key,
        },
      });
      await db.contentActivity.create({ data: { contentItemId: copy.id, actorUserId: null, action: "created", note: "Created from a recurring post. Review it, then schedule." } });
      await notify(
        src.workspaceId,
        { userIds: [src.createdById] },
        { type: "recurring_post", title: `Recurring post ready to review: ${src.title || "Untitled post"}`, body: copyNotice(at, zone), link: `/app/studio/${copy.id}` },
      );
      tally.created++;
    } catch (err) {
      // Another run created this date's copy first (unique index); nothing to do.
      if (!(err instanceof Error && /Unique constraint/i.test(err.message))) throw err;
    }
  }
}
