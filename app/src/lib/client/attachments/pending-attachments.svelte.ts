import { SvelteSet } from "svelte/reactivity";
import { webLocks } from "#lib/client/outbox/store.ts";
import { currentTaskOptions } from "#lib/client/query-options.ts";
import { draftKeys } from "#lib/client/ui/draft-keys.ts";
import { readKept, writeKept } from "#lib/client/ui/drafts.svelte.ts";
import { describeFailedOperation } from "#lib/client/ui/extract-error-message.ts";
import { showErrorToast } from "#lib/client/ui/toast-store.svelte.ts";
import type { AttachmentMeta } from "#lib/types.ts";
import { uploadAttachment } from "./attachment-utils.ts";

type Pending = { files: { name: string; size?: number }[] };
const uploading = new SvelteSet<number>();

export function startTaskAttachments(
  taskId: number,
  files: File[],
  missing: string[],
  refresh: () => Promise<void>,
): Promise<void> {
  const key = draftKeys.taskAttachments(taskId);
  // pyfltr: allow-comment — 本文の書きかけを消す前に添付名を残し、送信と一覧の更新が済むまで他のタブの復旧を待たせる。
  return new Promise<void>((resolve, reject) => {
    const upload = async () => {
      uploading.add(taskId);
      try {
        // pyfltr: allow-comment — 同名の添付を1件ずつ照合するため、途中で成功した分も含め、最初の件数を残す。
        writeKept(key, {
          files: [
            ...files.map(({ name, size }) => ({ name, size })),
            ...missing.map((name) => ({ name })),
          ],
        } satisfies Pending);
        resolve();
        let complete = missing.length === 0;
        for (const file of files) {
          try {
            await uploadAttachment(taskId, file);
          } catch (error) {
            complete = false;
            showErrorToast(describeFailedOperation(error));
          }
        }
        if (complete) writeKept(key, undefined);
        await refresh();
      } finally {
        uploading.delete(taskId);
      }
    };
    const sent = navigator.locks ? webLocks.hold(key, upload) : upload();
    void sent.catch((error) => {
      showErrorToast(describeFailedOperation(error));
      reject(error);
    });
  });
}

export async function missingAttachments(
  taskId: number,
  attachments: AttachmentMeta[],
): Promise<string[]> {
  if (taskId <= 0 || uploading.has(taskId)) return [];
  const key = draftKeys.taskAttachments(taskId);
  let pending = readKept<Pending>(key);
  if (!Array.isArray(pending?.files)) return [];
  let saved = [...attachments];
  if (navigator.locks) {
    const waiting = await webLocks.isHeld(key);
    // pyfltr: allow-comment — 送信元が閉じてロックが解放された場合も、待つ前の一覧で付け直しを案内しない。
    pending = await webLocks.hold(key, async () => readKept<Pending>(key));
    if (!Array.isArray(pending?.files)) return [];
    if (waiting) {
      const task = await currentTaskOptions(taskId).queryFn();
      if (!task) return [];
      saved = [...task.attachments];
    }
  }
  const missing = pending.files.filter(({ name, size }) => {
    const index = saved.findIndex(
      (file) =>
        file.filename === name && (size === undefined || file.size === size),
    );
    if (index < 0) return true;
    saved.splice(index, 1);
    return false;
  });
  if (!missing.length) writeKept(key, undefined);
  return missing.map(({ name }) => name);
}
