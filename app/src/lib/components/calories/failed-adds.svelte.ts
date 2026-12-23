import {
  readKept,
  watchKept,
  writeKept,
} from "#lib/client/ui/drafts.svelte.ts";
import type { UnsavedEntry } from "./unsaved.ts";

type Entry<T> = UnsavedEntry<T> & { key: string };

// pyfltr: allow-comment — 送れなかった追加を、画面を移っても再読み込みしても一覧に残す
// pyfltr: allow-comment — 送信の結果は、画面を閉じた後に届くことがある。保存先を正とし、開いている画面は変化を受けて読み直す。
export function createFailedAdds<T>(name: string) {
  const stored = () => readKept<{ entries: Entry<T>[] }>(name)?.entries;
  let entries = $state.raw<Entry<T>[]>(stored() ?? []);
  $effect(() => watchKept(name, () => (entries = stored() ?? [])));

  function update(change: (current: Entry<T>[]) => Entry<T>[]): void {
    const next = change(stored() ?? entries);
    entries = next;
    writeKept(name, next.length > 0 ? { entries: next } : undefined);
  }

  return {
    get entries() {
      return entries;
    },
    add(key: string, label: string, value: T): void {
      update((current) => [
        ...current.filter((entry) => entry.key !== key),
        { key, label, value },
      ]);
    },
    remove(key: symbol | string): void {
      if (entries.some((entry) => entry.key === key))
        update((current) => current.filter((entry) => entry.key !== key));
    },
  };
}
