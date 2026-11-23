/**
 * Late posts (pure, safe for client and server). A post that would start publishing more than
 * LATE_PUBLISH_LIMIT_MS after its time (the scheduler or the database was down, say) isn't posted late:
 * lib/late-posts-run.ts moves it to a new time, holds it for a person, or skips it, and says so.
 */

/** How late a post may still start publishing. Later than this, nothing goes out without a new time. */
export const LATE_PUBLISH_LIMIT_MS = 2 * 3600_000;

/**
 * Fully automatic plan posts up to this late move to the next free day; older ones are skipped. After a
 * long outage, moving a week of posts one free day at a time would push every later plan back by a week.
 */
export const MAX_MOVE_LATE_MS = 24 * 3600_000;

/** Missed posts within this window share one notification, so a long outage doesn't send dozens. */
export const MISSED_NOTICE_WINDOW_MS = 12 * 3600_000;

/** What happened to a post that missed its time. */
export type MissedAction = "moved" | "held" | "skipped";

export function isTooLate(scheduledAt: Date, now: Date = new Date()): boolean {
  return now.getTime() - scheduledAt.getTime() > LATE_PUBLISH_LIMIT_MS;
}

/**
 * A job that sat due for longer than the limit before anything ran it: the scheduler or the database
 * was down. (A healthy retry or a cut-off run picked up again is only minutes past its run time.)
 */
export function ranFarTooLate(jobRunAt: Date, now: Date = new Date()): boolean {
  return now.getTime() - jobRunAt.getTime() > LATE_PUBLISH_LIMIT_MS;
}

export function missedActionOf(response: string): MissedAction | null {
  try {
    const action = (JSON.parse(response) as { action?: unknown }).action;
    return action === "moved" || action === "held" || action === "skipped" ? action : null;
  } catch {
    return null;
  }
}

export type MissedCounts = Record<MissedAction, number>;

/** The notification for posts that missed their time. The counts come first, so they fit the bell's two lines. */
export function missedNotice(c: MissedCounts): { title: string; body: string } {
  const total = c.moved + c.held + c.skipped;
  const one = total === 1;
  const title = `${total} post${one ? "" : "s"} missed ${one ? "its" : "their"} time`;
  const parts = [
    c.moved ? `${c.moved} moved to a new time automatically.` : "",
    c.held ? `${c.held} back in Approved: pick a new time.` : "",
    c.skipped ? `${c.skipped} skipped: couldn't be moved to a new time (the publishing log says why).` : "",
    `RF Media couldn't publish ${one ? "it" : "them"} within 2 hours of the planned time, so nothing went out late.`,
  ];
  return { title, body: parts.filter(Boolean).join(" ") };
}
