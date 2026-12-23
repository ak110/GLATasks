import { untrack } from "svelte";
import { SvelteMap } from "svelte/reactivity";
import { showErrorToast } from "#lib/client/ui/toast-store.svelte.ts";
import { holdUnsavedDraft } from "#lib/client/ui/user-busy.ts";

// pyfltr: allow-comment — 書きかけの入力を端末のブラウザーに残し、次に同じ所を開いた時に戻す
// pyfltr: allow-comment — 利用者と`key`（画面と対象）ごとに分け、保存に成功した時と、元の内容に戻した時に消す。
// pyfltr: allow-comment — パスワードなどの秘密の値には使わない。

type Stored = { base: unknown; value: unknown };
export type DraftSubmission = { key: string | undefined; value: string };

const PREFIX = "glatasks:draft:";
let userId: number | undefined;
let failureNotified = false;
const aliases = new SvelteMap<string, string>();
const files = new SvelteMap<string, File[]>();
let mounted: ((key: string, submitted: string) => void)[] = [];

export function setDraftUser(id: number | undefined): void {
  userId = id;
}

function storageKey(key: string): string | undefined {
  if (userId === undefined) return;
  return `${PREFIX}${userId}:${aliases.get(key) ?? key}`;
}

function load(key: string): Stored | undefined {
  const target = storageKey(key);
  if (!target) return;
  try {
    const raw = localStorage.getItem(target);
    return raw === null ? undefined : (JSON.parse(raw) as Stored);
  } catch {
    return;
  }
}

function save(key: string, draft: Stored): boolean {
  const target = storageKey(key);
  if (!target) return false;
  try {
    localStorage.setItem(target, JSON.stringify(draft));
    return true;
  } catch {
    if (!failureNotified)
      showErrorToast(
        "書きかけをこの端末に残せませんでした。閉じる前に保存してください",
      );
    failureNotified = true;
    return false;
  }
}

function remove(key: string): void {
  const target = storageKey(key);
  if (!target) return;
  files.delete(target);
  try {
    localStorage.removeItem(target);
  } catch {}
}

function dropIfSame(key: string, submitted: string): void {
  const stored = load(key);
  if (stored && JSON.stringify(stored.value) === submitted) remove(key);
}

// pyfltr: allow-comment — 送信した内容の書きかけを消す。送信の後に書き足した分は、送信した内容からの変更として残す。
export function settleDraft({ key, value }: DraftSubmission): void {
  if (key === undefined) return;
  dropIfSame(key, value);
  const rest = load(key);
  if (rest) save(key, { ...rest, base: JSON.parse(value) });
  for (const settle of mounted) settle(key, value);
}

export function dropDraft({ key, value }: DraftSubmission): void {
  if (key !== undefined) dropIfSame(key, value);
}

// pyfltr: allow-comment — 未送信の項目の仮のIDが実際のIDに替わった時に、書きかけも付け替える。
export function moveDraft(from: string, to: string): void {
  const stored = load(from);
  remove(from);
  aliases.set(from, to);
  if (stored && !load(to)) save(to, stored);
}

// pyfltr: allow-comment — ファイルは保存できないため、再読み込みするまでの間だけ持つ。
export function keepDraftFiles(key: string, selected: File[]): void {
  const target = storageKey(key);
  if (!target) return;
  if (selected.length > 0) files.set(target, selected);
  else files.delete(target);
}

export function keptDraftFiles(key: string): File[] {
  const target = storageKey(key);
  return (target && files.get(target)) || [];
}

// pyfltr: allow-comment — 項目を変えた新しいバージョンが、前のバージョンの書きかけを読んで壊れないようにする。
function sameShape(expected: unknown, actual: unknown): boolean {
  if (Array.isArray(expected)) return Array.isArray(actual);
  if (typeof expected === "object" && expected !== null) {
    if (typeof actual !== "object" || actual === null) return false;
    const values = actual as Record<string, unknown>;
    return Object.entries(expected).every(
      ([name, value]) => name in values && sameShape(value, values[name]),
    );
  }
  // pyfltr: allow-comment — 空にした数値の欄は、値がnullになる。
  if (typeof expected === "number" && actual === null) return true;
  return typeof expected === typeof actual;
}

interface DraftOptions<T> {
  key: () => string | undefined;
  read: () => T;
  apply: (value: T) => void;
  // pyfltr: allow-comment — 編集前の内容が変わったかを比べる前に、保存で変わる表記をそろえる。
  normalize?: (value: T) => T;
  // pyfltr: allow-comment — 再読み込みすると失う入力があるか。
  volatile?: () => boolean;
}

export function createDraft<T extends object>({
  key,
  read,
  apply,
  normalize = (value) => value,
  volatile = () => false,
}: DraftOptions<T>) {
  // pyfltr: allow-comment — 保存先は開いた時に決める。開いたまま対象が変わる間に、前の対象の入力を次の対象へ書かないため。
  let session = $state.raw<{
    kind: "add" | "edit";
    initial: string;
    key: string | undefined;
  }>();
  let conflict = $state.raw<{ draft: T; current: T }>();
  let restored = $state(false);
  let persisted = false;
  const current = $derived(JSON.stringify(read()));
  const dirty = $derived(
    session !== undefined &&
      conflict === undefined &&
      current !== session.initial,
  );
  const parse = (value: string) => JSON.parse(value) as T;

  $effect(() => {
    if (!session || conflict || session.key === undefined) return;
    if (dirty)
      persisted = save(session.key, {
        base: parse(session.initial),
        value: parse(current),
      });
    else {
      remove(session.key);
      restored = false;
    }
  });

  $effect(() => {
    if (dirty) return holdUnsavedDraft(() => persisted && !volatile());
  });

  $effect(() => {
    const settle = (settledKey: string, submitted: string) => {
      if (
        session?.key === undefined ||
        storageKey(session.key) !== storageKey(settledKey)
      )
        return;
      if (session.kind === "edit") {
        session = { ...session, initial: submitted };
        if (!conflict) {
          if (!dirty) restored = false;
        } else if (JSON.stringify(conflict.draft) === submitted)
          show(parse(submitted), false);
        else conflict = { ...conflict, current: parse(submitted) };
      } else if (current === submitted) {
        apply(parse(session.initial));
        restored = false;
      }
    };
    mounted = [...mounted, settle];
    return () => {
      mounted = mounted.filter((other) => other !== settle);
    };
  });

  function show(value: T, isRestored: boolean): void {
    conflict = undefined;
    apply(value);
    restored = isRestored;
  }

  return {
    get dirty() {
      return dirty;
    },
    get restored() {
      return restored && dirty;
    },
    get kind() {
      return session?.kind;
    },
    get conflict() {
      return conflict;
    },
    // pyfltr: allow-comment — 元の内容を欄へ入れ、残っている書きかけがあれば戻す
    // pyfltr: allow-comment — 編集では、書き始めた後に元の内容が変わっていれば、どちらを使うかを選ぶまで欄へ入れない。
    open(initial: T, kind: "add" | "edit"): void {
      untrack(() => {
        show(initial, false);
        const base = read();
        const initialText = JSON.stringify(base);
        const target = key();
        session = { kind, initial: initialText, key: target };
        const stored = target === undefined ? undefined : load(target);
        if (!stored || !sameShape(base, stored.value)) return;
        const value = stored.value as T;
        if (JSON.stringify(value) === initialText) return;
        const changed =
          kind === "edit" &&
          (!sameShape(base, stored.base) ||
            JSON.stringify(normalize(stored.base as T)) !==
              JSON.stringify(normalize(base)));
        if (changed) conflict = { draft: value, current: base };
        else show(value, true);
      });
    },
    close(): void {
      session = undefined;
      conflict = undefined;
      restored = false;
    },
    discard(): void {
      if (session) show(parse(session.initial), false);
    },
    useDraft(): void {
      if (conflict) show(conflict.draft, true);
    },
    useCurrent(): void {
      if (conflict) show(conflict.current, false);
    },
    submission(): DraftSubmission {
      return { key: session?.key, value: current };
    },
  };
}
export type Draft<T extends object> = ReturnType<typeof createDraft<T>>;
