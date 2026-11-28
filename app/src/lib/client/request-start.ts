const waiters = new Set<() => void>();

export function notifyRequestStarted(): void {
  for (const resolve of waiters) resolve();
}

export function waitForRequestStart(timeoutMs = 100): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      waiters.delete(done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    waiters.add(done);
  });
}
