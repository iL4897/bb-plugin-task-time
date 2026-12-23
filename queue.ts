/** Runs calls with the same key one after another, so two windows never read on from the same place at once */
export function createQueue() {
  const tails = new Map<string, Promise<unknown>>();
  return <T>(key: string, run: () => Promise<T>): Promise<T> => {
    const next = (tails.get(key) ?? Promise.resolve()).then(run, run);
    tails.set(key, next);
    const done = () => { if (tails.get(key) === next) tails.delete(key); };
    next.then(done, done);
    return next;
  };
}
