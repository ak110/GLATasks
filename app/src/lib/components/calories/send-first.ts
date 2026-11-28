import { waitForRequestStart } from "#lib/client/request-start.ts";

export type Cleared = { session: symbol; snapshot: string };

export function startRequest(run: () => unknown): Promise<boolean> {
  try {
    return Promise.resolve(run()).then(
      () => true,
      () => false,
    );
  } catch {
    return Promise.resolve(false);
  }
}

export async function clearAfterSend(clear: () => Cleared): Promise<Cleared> {
  await waitForRequestStart();
  return clear();
}
