import { waitForRequestStart } from "#lib/client/request-start.ts";

export type FormVersion = { session: symbol; snapshot: string };

export function sameForm(a: FormVersion, b: FormVersion): boolean {
  return a.session === b.session && a.snapshot === b.snapshot;
}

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

export async function clearAfterSend(
  path: string,
  saved: Promise<unknown>,
  clear: () => FormVersion | undefined,
): Promise<FormVersion | undefined> {
  await Promise.race([waitForRequestStart(path), saved]);
  return clear();
}
