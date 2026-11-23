/**
 * The time left for one publish, shared out between its steps. A scheduled publish gets a fixed share of
 * the job run (app/api/jobs/run is stopped after 60 seconds), so a slow step ends as an ordinary error
 * that's retried later, instead of the run being stopped halfway through a post. Used by the Facebook
 * and LinkedIn adapters, each with its own "out of time" error.
 */
export function publishClock(totalMs: number, outOfTime: () => Error) {
  const end = Date.now() + totalMs;
  const left = () => end - Date.now();
  return {
    /**
     * How long the next call may take: its own limit, or what's left if that's less. A call that would
     * get under a quarter of its limit isn't started, since it would most likely time out.
     */
    timeoutFor(limitMs: number) {
      const ms = Math.min(limitMs, left());
      if (ms < limitMs / 4) throw outOfTime();
      return ms;
    },
    /**
     * Its whole limit, or not started at all: for a call whose answer mustn't be cut short, like the one
     * that creates a post. Giving up on that answer midway would leave it unknown whether the post exists.
     */
    wholeFor(limitMs: number) {
      if (left() < limitMs) throw outOfTime();
      return limitMs;
    },
    /** Waits for a step that can't be stopped midway (reading and converting a photo), until the time is up. */
    async within<T>(step: Promise<T>): Promise<T> {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(outOfTime()), Math.max(0, left()));
      });
      try {
        return await Promise.race([step, late]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export type PublishClock = ReturnType<typeof publishClock>;
