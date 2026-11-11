/**
 * Runs `fn` on each item, at most `limit` at a time, and returns the results in the items' order
 * (not the order they finished in). A few at a time keeps a long list inside a request's time limit
 * without sending a platform everything at once.
 *
 * After a failure no new item is started. The calls already running are waited for, so nothing is
 * left running in the background, and then the first error is thrown.
 */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  const errors: unknown[] = [];
  let next = 0;
  const worker = async () => {
    while (!errors.length && next < items.length) {
      const i = next++;
      try {
        results[i] = await fn(items[i]!, i);
      } catch (err) {
        errors.push(err);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  if (errors.length) throw errors[0];
  return results;
}
