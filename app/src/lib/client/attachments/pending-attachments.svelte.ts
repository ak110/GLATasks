import { SvelteSet } from "svelte/reactivity";
import { draftKeys } from "#lib/client/ui/draft-keys.ts";
import { readKept, writeKept } from "#lib/client/ui/drafts.svelte.ts";
import { describeFailedOperation } from "#lib/client/ui/extract-error-message.ts";
import { showErrorToast } from "#lib/client/ui/toast-store.svelte.ts";
import type { AttachmentMeta } from "#lib/types.ts";
import { uploadAttachment } from "./attachment-utils.ts";

type Pending = { files: { name: string; size?: number }[] };
const uploading = new SvelteSet<number>();

export async function uploadTaskAttachments(
  taskId: number,
  files: File[],
  missing: string[],
  refresh: () => Promise<void>,
): Promise<void> {
  const key = draftKeys.taskAttachments(taskId);
  uploading.add(taskId);
  // pyfltr: allow-comment — 同名の添付を1件ずつ照合するため、途中で成功した分も含め、最初の件数を残す。
  writeKept(key, {
    files: [
      ...files.map(({ name, size }) => ({ name, size })),
      ...missing.map((name) => ({ name })),
    ],
  } satisfies Pending);
  let complete = missing.length === 0;
  try {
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
}

export function missingAttachments(
  taskId: number,
  attachments: AttachmentMeta[],
): string[] {
  if (taskId <= 0 || uploading.has(taskId)) return [];
  const key = draftKeys.taskAttachments(taskId);
  const pending = readKept<Pending>(key);
  if (!Array.isArray(pending?.files)) return [];
  const saved = [...attachments];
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
