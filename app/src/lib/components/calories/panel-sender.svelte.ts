import { showFailureInEditor } from "#lib/client/query-client.ts";
import { extractErrorMessage } from "#lib/client/ui/extract-error-message.ts";
import { onDestroy } from "svelte";
import {
  dropDraft,
  settleDraft,
  type Draft,
  type DraftSubmission,
} from "#lib/client/ui/drafts.svelte.ts";
import { createFailedAdds } from "./failed-adds.svelte.ts";
import { createKeyedQueue } from "./keyed-queue.ts";
import {
  clearAfterSend,
  sameForm,
  startRequest,
  type FormVersion,
} from "./send-first.ts";
import {
  addUnsaved,
  createLatestTracker,
  removeUnsaved,
  type UnsavedEntry,
} from "./unsaved.ts";

export type PanelJob<Target, Value> = {
  // pyfltr: allow-comment — 編集する項目。追加ではundefined。
  target: Target | undefined;
  value: Value;
  // pyfltr: allow-comment — 編集の書きかけは、保存に成功した時に消す。
  draft: DraftSubmission | undefined;
  error?: Error;
};

interface PanelSenderOptions<
  Target extends { id: number },
  Value extends object,
  Job extends PanelJob<Target, Value>,
> {
  // pyfltr: allow-comment — 送れなかった追加を端末に残す時の名前。
  failedKey: string;
  createPath: string;
  updatePath: string;
  create: (job: Job) => unknown;
  update: (target: Target, job: Job) => unknown;
  // pyfltr: allow-comment — 追加だけが持つ、二重の登録を防ぐ番号。
  requestId: (job: Job) => string | undefined;
  label: (job: Job) => string;
  addDraft: Draft<Value>;
  editDraft: Draft<Value>;
  editing: () => (Value & { session: symbol; error?: string }) | undefined;
  openEdit: (target: Target, job: Job) => void;
  closeEdit: () => void;
  fillAdd: (job: Job) => void;
}

// pyfltr: allow-comment — カロリーの品目・記録・自動記録の欄を、送信を始めた時に空け、失敗した入力を欄か未保存の一覧へ戻す
export function createPanelSender<
  Target extends { id: number },
  Value extends object,
  Job extends PanelJob<Target, Value>,
>(options: PanelSenderOptions<Target, Value, Job>) {
  const { addDraft, editDraft } = options;
  const updates = createKeyedQueue();
  const markLatest = createLatestTracker();
  const failedAdds = createFailedAdds<Job>(options.failedKey);
  let unsaved = $state.raw<UnsavedEntry<Job>[]>([]);
  let pending = $state(0);
  let addSession = Symbol();
  let dispatching = false;
  let restored: { version: FormVersion; job: Job } | undefined;
  let destroyed = false;
  onDestroy(() => (destroyed = true));

  function formVersion(): FormVersion {
    const editing = options.editing();
    return {
      session: editing?.session ?? addSession,
      snapshot: JSON.stringify([editing, addDraft.submission().value]),
    };
  }

  function supersede(id: number): () => boolean {
    unsaved = unsaved.filter((entry) => entry.value.target?.id !== id);
    return markLatest(id);
  }

  function restoreForm(job: Job): void {
    if (job.target) {
      options.openEdit(job.target, job);
      const editing = options.editing();
      if (editing && job.error) {
        showFailureInEditor(job.error);
        editing.error = extractErrorMessage(job.error);
      }
      if (job.draft?.untouched) return;
      editDraft.restore();
      if (editing && !editDraft.conflict) Object.assign(editing, job.value);
    } else {
      addSession = Symbol();
      options.fillAdd(job);
      restored = { version: formVersion(), job };
    }
  }

  async function send(
    job: Job,
    clear?: () => FormVersion | undefined,
  ): Promise<void> {
    const { target } = job;
    const isLatest = target ? supersede(target.id) : () => true;
    pending++;
    const saved = startRequest(() =>
      target
        ? updates(target.id, async () => {
            try {
              await options.update(target, job);
            } catch (error) {
              job.error = error instanceof Error ? error : undefined;
              throw error;
            }
          })
        : options.create(job),
    );
    const cleared =
      clear &&
      (await clearAfterSend(
        target ? options.updatePath : options.createPath,
        saved,
        clear,
      ));
    const succeeded = await saved;
    if (succeeded && job.draft) settleDraft(job.draft);
    if (!succeeded && isLatest()) {
      const requestId = options.requestId(job);
      if (!destroyed && cleared && sameForm(cleared, formVersion()))
        restoreForm(job);
      else if (!target && requestId)
        failedAdds.add(requestId, options.label(job), job);
      else unsaved = addUnsaved(unsaved, options.label(job), job);
    }
    pending--;
  }

  function forget(entry: UnsavedEntry<Job>): void {
    unsaved = removeUnsaved(unsaved, entry.key);
    failedAdds.remove(entry.key);
  }

  return {
    get editError() {
      return options.editing()?.error;
    },
    get pending() {
      return pending > 0;
    },
    get entries(): UnsavedEntry<Job>[] {
      return [...failedAdds.entries, ...unsaved];
    },
    get canRestore() {
      return !options.editing() && !addDraft.dirty;
    },
    // pyfltr: allow-comment — 追加の欄を別の内容へ入れ替えた時に呼び、送信中の結果で今の欄を消したり戻したりしないようにする。
    renewAdd(): void {
      addSession = Symbol();
    },
    async submit(createJob: () => Job): Promise<void> {
      if (dispatching) return;
      const before = formVersion();
      // pyfltr: allow-comment — 失敗して欄へ戻した内容をそのまま送る時は、同じ番号で送り直して二重の登録を防ぐ。
      const job =
        restored && sameForm(restored.version, before)
          ? restored.job
          : createJob();
      restored = undefined;
      dispatching = true;
      await send(job, () => {
        dispatching = false;
        if (!sameForm(before, formVersion())) return undefined;
        if (options.editing()) options.closeEdit();
        else addDraft.discard();
        return formVersion();
      });
    },
    // pyfltr: allow-comment — 欄を使わない更新も、同じ項目の編集と送信の順をそろえる。
    async update(id: number, run: () => unknown): Promise<void> {
      supersede(id);
      await updates(id, run);
    },
    retry(entry: UnsavedEntry<Job>): void {
      forget(entry);
      void send(entry.value);
    },
    restore(entry: UnsavedEntry<Job>): void {
      forget(entry);
      restoreForm(entry.value);
    },
    dismiss(entry: UnsavedEntry<Job>): void {
      forget(entry);
      if (entry.value.draft) dropDraft(entry.value.draft);
    },
  };
}
