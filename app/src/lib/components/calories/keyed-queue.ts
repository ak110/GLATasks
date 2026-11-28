export type KeyedQueue = <R>(
  key: unknown,
  run: () => R | PromiseLike<R>,
) => Promise<R>;

export function createKeyedQueue(): KeyedQueue {
  const tails = new Map<unknown, Promise<unknown>>();
  return <R>(key: unknown, run: () => R | PromiseLike<R>): Promise<R> => {
    const previous = tails.get(key) ?? Promise.resolve();
    const next = previous.then(run);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    tails.set(key, tail);
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
    return next;
  };
}
