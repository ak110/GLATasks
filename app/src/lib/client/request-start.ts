type Waiter = { path: string; done: () => void };

const waiters = new Set<Waiter>();

function procedurePaths(url: string): string[] {
  const pathname = new URL(url, "http://localhost").pathname;
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  return decodeURIComponent(last).split(",");
}

export function notifyRequestStarted(url: string): void {
  const paths = procedurePaths(url);
  for (const waiter of waiters) if (paths.includes(waiter.path)) waiter.done();
}

export function waitForRequestStart(
  path: string,
  timeoutMs = 100,
): Promise<void> {
  return new Promise((resolve) => {
    const waiter: Waiter = {
      path,
      done: () => {
        clearTimeout(timer);
        waiters.delete(waiter);
        resolve();
      },
    };
    const timer = setTimeout(waiter.done, timeoutMs);
    waiters.add(waiter);
  });
}
