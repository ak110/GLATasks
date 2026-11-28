import { tick } from "svelte";

export type UnsavedEntry<T> = {
  key: symbol;
  label: string;
  value: T;
};

export function addUnsaved<T>(
  entries: UnsavedEntry<T>[],
  label: string,
  value: T,
): UnsavedEntry<T>[] {
  return [...entries, { key: Symbol(), label, value }];
}

export function removeUnsaved<T>(
  entries: UnsavedEntry<T>[],
  key: symbol,
): UnsavedEntry<T>[] {
  return entries.filter((entry) => entry.key !== key);
}

export function createLatestTracker(): (key: unknown) => () => boolean {
  const latest = new Map<unknown, symbol>();
  return (key) => {
    const token = Symbol();
    latest.set(key, token);
    return () => latest.get(key) === token;
  };
}

export async function findCreated<T extends { id: number }>(
  refresh: () => Promise<boolean>,
  rows: () => readonly T[],
  known: ReadonlySet<number>,
  matches: (row: T) => boolean,
): Promise<boolean | undefined> {
  if (!(await refresh())) return undefined;
  await tick();
  return rows().some((row) => !known.has(row.id) && matches(row));
}
