import { untrack } from "svelte";
import { SvelteMap, SvelteSet } from "svelte/reactivity";
import { showErrorToast } from "#lib/client/ui/toast-store.svelte.ts";
import { holdUnsavedDraft } from "#lib/client/ui/user-busy.ts";
import { draftKeys } from "./draft-keys.ts";

// pyfltr: allow-comment — 書きかけの入力を端末のブラウザーに残し、次に同じ所を開いた時に、利用者が選べば戻す
// pyfltr: allow-comment — 利用者と`key`（画面と対象）ごとに分け、保存に成功した時と、書いた内容を元に戻した時に消す。
// pyfltr: allow-comment — パスワードなどの秘密の値には使わない。

type Stored = {
  revision?: string;
  base: unknown;
  value: unknown;
  movedFrom?: string;
};
export type DraftSubmission = {
  revision?: string;
  key: string | undefined;
  value: string;
  // pyfltr: allow-comment — 残っている書きかけを戻さず、何も書かずに送った時は、その書きかけに触れない。
  untouched?: boolean;
};

const PREFIX = "glatasks:draft:";
let userId: number | undefined;
let failureNotified = false;
const aliases = new SvelteMap<string, string>();
const files = new SvelteMap<string, File[]>();
// pyfltr: allow-comment — 端末に保存できなかった内容。再読み込みするまでは、画面を移っても失わない。
const unsaved = new SvelteMap<string, object>();
// pyfltr: allow-comment — 応答を待っている送信。画面を開き直しても二重に送らず、結果が決まるまで書きかけを消さない。
const inFlight = new SvelteSet<DraftSubmission>();
type Outcome = "saved" | "failed";
let mounted: ((
  key: string,
  submitted: string,
  outcome: Outcome,
  base?: unknown,
) => void)[] = [];
let itemListeners: ((target: string) => void)[] = [];

export function setDraftUser(id: number | undefined): void {
  if (userId !== id) aliases.clear();
  userId = id;
}

function storageKey(key: string): string | undefined {
  if (userId === undefined) return;
  return `${PREFIX}${userId}:${untrack(() => aliases.get(key)) ?? key}`;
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

function save(key: string, draft: object): boolean {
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
export function settleDraft({ key, value, untouched }: DraftSubmission): void {
  if (key === undefined || untouched) return;
  const base = load(key)?.base;
  dropIfSame(key, value);
  const rest = load(key);
  if (rest) save(key, { ...rest, base: JSON.parse(value) });
  for (const notify of mounted) notify(key, value, "saved", base);
}

// pyfltr: allow-comment — 送信済みの操作が端末に残っていても、同じ内容を新しく書いた下書きは消さない。
export function settleAdoptedDraft(submission: DraftSubmission): void {
  if (
    submission.key &&
    submission.revision &&
    load(submission.key)?.revision === submission.revision
  )
    settleDraft(submission);
}

function isSending(key: string | undefined, value?: string): boolean {
  const resolve = (id: string | undefined) =>
    id === undefined ? undefined : (aliases.get(id) ?? id);
  const target = resolve(key);
  return [...inFlight].some(
    (pending) =>
      resolve(pending.key) === target &&
      (value === undefined || value === pending.value),
  );
}

// pyfltr: allow-comment — 書きかけを送り、成功したら消す。同じ内容の応答を待っている間は送らずにfalseを返す。
export async function submitDraft(
  submission: DraftSubmission,
  send: () => Promise<boolean>,
): Promise<boolean> {
  if (isSending(submission.key, submission.value)) return false;
  inFlight.add(submission);
  try {
    const succeeded = await send();
    if (succeeded) settleDraft(submission);
    else if (submission.key !== undefined && !submission.untouched)
      for (const notify of mounted)
        notify(submission.key, submission.value, "failed");
    return succeeded;
  } finally {
    inFlight.delete(submission);
  }
}

// pyfltr: allow-comment — 送れなかった追加のように、入力欄の外に残す内容を、同じ利用者の保存先で読み書きする。
export function readKept<T>(key: string): T | undefined {
  const target = storageKey(key);
  return ((target && unsaved.get(target)) ?? load(key)) as T | undefined;
}

export function writeKept(key: string, value: object | undefined): void {
  const target = storageKey(key);
  if (!target) return;
  unsaved.delete(target);
  if (value === undefined) remove(key);
  else if (!save(key, value)) unsaved.set(target, value);
  for (const listener of itemListeners) listener(target);
}

export function watchKept(key: string, onChange: () => void): () => void {
  const listener = (target: string) => {
    if (target === storageKey(key)) onChange();
  };
  itemListeners = [...itemListeners, listener];
  return () => {
    itemListeners = itemListeners.filter((other) => other !== listener);
  };
}

export function dropDraft({ key, value }: DraftSubmission): void {
  if (key !== undefined) dropIfSame(key, value);
}

// pyfltr: allow-comment — 未送信の項目の仮のIDが実際のIDに替わった時に、書きかけも付け替える。
export function moveDraft(from: string, to: string): void {
  if (aliases.has(from)) return;
  const stored = load(from);
  const current = load(to);
  // pyfltr: allow-comment — 別タブが先に移したままなら、通知が届くまでに仮IDへ書き足した分を反映する。実IDで新しく書いた分は残す。
  if (stored && (!current || current.movedFrom === from)) {
    if (save(to, { ...stored, movedFrom: from })) remove(from);
  } else if (stored) remove(from);
  aliases.set(from, to);
  const target = storageKey(to);
  if (target) for (const listener of itemListeners) listener(target);
}

// pyfltr: allow-comment — 別タブの送信通知より先に編集元を閉じた時は、残った仮IDの書きかけから送信結果をたどる。
export async function recoverMovedDrafts(
  lookup: (localId: number) => Promise<{ id: number } | undefined>,
): Promise<void> {
  const owner = userId;
  if (owner === undefined) return;
  const prefix = `${PREFIX}${owner}:`;
  for (const target of Object.keys(localStorage)) {
    if (!target.startsWith(prefix)) continue;
    const key = target.slice(prefix.length);
    const localId = Number(key.split(":").at(-1));
    if (!(localId < 0)) continue;
    const keyOf = [draftKeys.taskEdit, draftKeys.recordEdit].find(
      (format) => format(localId) === key,
    );
    if (!keyOf) continue;
    const pair = await lookup(localId);
    if (owner !== userId) return;
    if (pair) moveDraft(key, keyOf(pair.id));
  }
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
  // pyfltr: allow-comment — 送った内容の追加が済んだ時に、欄がすでに書き換わっていれば呼ぶ。
  onAdded?: (submitted: T) => void;
  // pyfltr: allow-comment — 再読み込みすると失う入力があるか。
  volatile?: () => boolean;
}

export function createDraft<T extends object>({
  key,
  read,
  apply,
  normalize = (value) => value,
  onAdded,
  volatile = () => false,
}: DraftOptions<T>) {
  // pyfltr: allow-comment — 保存先は開いた時に決める。開いたまま対象が変わる間に、前の対象の入力を次の対象へ書かないため。
  let session = $state.raw<{
    kind: "add" | "edit";
    initial: string;
    key: string | undefined;
  }>();
  let conflict = $state.raw<{ draft: T; current: T }>();
  // pyfltr: allow-comment — 前回の書きかけが残っていて、戻すことも新しく書き始めることもしていない。
  let offered = $state(false);
  // pyfltr: allow-comment — 戻すボタンの場所を、書き始めた後も残す。詰めると欄が動き、続けて押した操作が外れる。
  let reserved = $state(false);
  // pyfltr: allow-comment — 保存先の書きかけを、この画面が消してよいか。開いた後に別のタブが残した書きかけは消さない。
  let owned = false;
  let persisted = false;
  let revision: string | undefined;
  let saved: string | undefined;
  const current = $derived(JSON.stringify(read()));
  const dirty = $derived(
    session !== undefined &&
      conflict === undefined &&
      current !== session.initial,
  );
  const parse = (value: string) => JSON.parse(value) as T;
  const normalized = (value: T) => JSON.stringify(normalize(value));

  function persist(): void {
    if (session?.key === undefined) return;
    const source = JSON.stringify([session.key, session.initial, current]);
    if (saved === source) return;
    saved = source;
    revision = crypto.randomUUID();
    persisted = save(session.key, {
      revision,
      base: parse(session.initial),
      value: parse(current),
    });
  }

  $effect(() => {
    if (!session || conflict || session.key === undefined) return;
    if (dirty) {
      offered = false;
      owned = true;
      persist();
      return;
    }
    saved = undefined;
    if (!offered && owned && !isSending(session.key, current)) {
      owned = false;
      remove(session.key);
    }
  });

  $effect(() => {
    if (dirty) return holdUnsavedDraft(() => persisted && !volatile());
  });

  $effect(() => {
    const settle = (
      settledKey: string,
      submitted: string,
      outcome: Outcome,
      base?: unknown,
    ) => {
      if (
        session?.key === undefined ||
        storageKey(session.key) !== storageKey(settledKey)
      )
        return;
      if (offered && !dirty) {
        const stored = load(session.key);
        // pyfltr: allow-comment — 保存前の内容を表示していれば、保存した内容へ進める。別の端末の新しい変更は、遅れた応答で置き換えない。
        if (
          session.kind === "edit" &&
          outcome === "saved" &&
          JSON.stringify(base) === session.initial
        )
          rebase(parse(submitted));
        else if (
          session.kind === "edit" &&
          outcome === "failed" &&
          current === submitted &&
          stored &&
          sameShape(parse(current), stored.base)
        )
          rebase(stored.base as T);
        offered = findOffer() !== undefined;
      } else if (outcome === "failed") {
        // pyfltr: allow-comment — 応答の前に書き換えた一覧から開くと、送った内容が元の内容になっている。保存前の内容へ戻す。
        const stored = load(session.key);
        if (session.kind !== "edit" || dirty || current !== submitted) return;
        if (!stored || !sameShape(parse(current), stored.base)) return;
        session = { ...session, initial: JSON.stringify(stored.base) };
      } else if (session.kind === "edit") {
        session = { ...session, initial: submitted };
        if (!conflict) return;
        if (JSON.stringify(conflict.draft) === submitted)
          show(parse(submitted));
        else conflict = { ...conflict, current: parse(submitted) };
      } else if (current === submitted) {
        reserved = false;
        apply(parse(session.initial));
      } else onAdded?.(parse(submitted));
    };
    mounted = [...mounted, settle];
    return () => {
      mounted = mounted.filter((other) => other !== settle);
    };
  });

  // pyfltr: allow-comment — 別のタブが同じ書きかけを消した時、同じ内容なら合わせて消し、違えばこの画面の内容を残し直す。
  $effect(() => {
    const onStorage = ({ key: target, oldValue, newValue }: StorageEvent) => {
      if (!session?.key || target !== storageKey(session.key)) return;
      if (offered && !dirty) offered = findOffer() !== undefined;
      if (!dirty || newValue !== null || oldValue === null) return;
      const removed = (JSON.parse(oldValue) as Stored).value;
      if (
        session.kind === "add" &&
        sameShape(parse(session.initial), removed) &&
        normalized(removed as T) === normalized(parse(current))
      )
        show(parse(session.initial));
      else
        persisted = save(session.key, {
          revision,
          base: parse(session.initial),
          value: parse(current),
        });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  });

  function show(value: T): void {
    conflict = undefined;
    apply(value);
  }

  function rebase(value: T): void {
    if (!session) return;
    apply(value);
    session = { ...session, initial: JSON.stringify(read()) };
  }

  // pyfltr: allow-comment — 戻す前に別のタブが書き換えることがあるため、押した時にも保存先を読み直す。
  function findOffer(): { base: unknown; value: T } | undefined {
    if (session?.key === undefined) return;
    const stored = load(session.key);
    if (!stored || !sameShape(parse(session.initial), stored.value)) return;
    if (JSON.stringify(stored.value) === session.initial) return;
    return { base: stored.base, value: stored.value as T };
  }

  $effect(() => {
    if (session?.kind !== "edit" || !session.key) return;
    return watchKept(session.key, () => {
      if (!dirty && !conflict && findOffer()) {
        owned = false;
        offered = reserved = true;
      }
    });
  });

  return {
    get sending() {
      return isSending(session?.key);
    },
    get dirty() {
      return dirty;
    },
    get offered() {
      return offered && !dirty;
    },
    get reserved() {
      return reserved;
    },
    get conflict() {
      return conflict;
    },
    // pyfltr: allow-comment — 元の内容を欄へ入れる。残っている書きかけは、閉じて捨てたつもりのこともあるため、`restore`を呼ぶまで入れない。
    open(initial: T, kind: "add" | "edit"): void {
      untrack(() => {
        show(initial);
        session = { kind, initial: JSON.stringify(read()), key: key() };
        const found = findOffer();
        offered = reserved = found !== undefined;
        owned = !offered;
        // pyfltr: allow-comment — 送信の結果を待っている内容は、捨てたものではない。空にして次を書かせると、失敗した時に失う。
        if (
          found &&
          session.key !== undefined &&
          isSending(session.key, JSON.stringify(found.value))
        ) {
          reserved = false;
          this.restore();
        }
      });
    },
    // pyfltr: allow-comment — 編集では、書き始めた後に元の内容が変わっていれば、どちらを使うかを選ぶまで欄へ入れない。
    restore(): void {
      const found = findOffer();
      offered = false;
      owned = true;
      if (!session || !found) return;
      const base = parse(session.initial);
      const changed =
        session.kind === "edit" &&
        (!sameShape(base, found.base) ||
          normalized(found.base as T) !== normalized(base));
      if (changed) conflict = { draft: found.value, current: base };
      else show(found.value);
    },
    close(): void {
      session = undefined;
      conflict = undefined;
      offered = reserved = false;
    },
    discard(): void {
      if (!session) return;
      if (dirty) reserved = false;
      show(parse(session.initial));
    },
    useDraft(): void {
      if (conflict) show(conflict.draft);
    },
    useCurrent(): void {
      if (conflict) show(conflict.current);
    },
    submission(): DraftSubmission {
      // pyfltr: allow-comment — 送信に付ける`revision`を、端末に残す書きかけと一致させる。
      if (dirty) persist();
      return {
        key: session?.key,
        revision,
        value: current,
        ...(offered && !dirty && { untouched: true }),
      };
    },
  };
}
export type Draft<T extends object> = ReturnType<typeof createDraft<T>>;
