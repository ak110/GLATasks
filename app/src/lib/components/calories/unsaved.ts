export type UnsavedEntry<T> = {
  key: symbol | string;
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
  key: symbol | string,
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
