import { queryClient } from "#lib/client/query-client.ts";
import { queryKeys } from "#lib/client/query-options.ts";
import { refetchFull } from "#lib/client/query-refetch.ts";
import { invalidateEventQueries } from "#lib/client/query-sync.ts";
import {
  checkConnectivity,
  CONNECTIVITY_RECOVERED_EVENT,
} from "#lib/client/sse/connection-recovery.svelte.ts";
import {
  moveDraft,
  recoverMovedDrafts,
  settleAdoptedDraft,
} from "#lib/client/ui/drafts.svelte.ts";
import { draftKeys } from "#lib/client/ui/draft-keys.ts";
import { extractErrorMessage } from "#lib/client/ui/extract-error-message.ts";
import { SSE_EVENTS } from "#lib/sse-events.ts";
import { classifySendError, sendOperation } from "./operations.ts";
import { createOutbox } from "./outbox.svelte.ts";
import { createIndexedDbStore, webLocks } from "./store.ts";

const CHANNEL_NAME = "glatasks-outbox";
let channel: BroadcastChannel | undefined;

const targets = [
  {
    prefix: "task.",
    event: SSE_EVENTS.tasksUpdated,
    key: queryKeys.activeTasks,
  },
  {
    prefix: "record.",
    event: SSE_EVENTS.caloriesUpdated,
    key: ["calories", "records"],
  },
] as const;

const store = createIndexedDbStore();
let fallbackId = 0;

export async function createLocalId(): Promise<{
  localId: number;
  directOnly?: true;
}> {
  try {
    return { localId: await store.reserveLocalId() };
  } catch {
    // pyfltr: allow-comment — タブ内の仮IDは保存先が復旧しても他のタブと共有できない。
    return { localId: --fallbackId, directOnly: true };
  }
}

export const outbox = createOutbox({
  store,
  locks: webLocks,
  isAvailable: () => "indexedDB" in globalThis && "locks" in navigator,
  send: sendOperation,
  classify: classifySendError,
  describeError: extractErrorMessage,
  refresh: async (operations) => {
    const since = Date.now();
    const needsFullTasks = operations.some(
      (op) => op.kind === "task.update" && op.state === "failed",
    );
    const results = await Promise.all(
      targets
        .filter(({ prefix }) =>
          operations.some(({ kind }) => kind.startsWith(prefix)),
        )
        .map(async ({ event, key }) => {
          if (event === SSE_EVENTS.tasksUpdated && needsFullTasks) {
            await refetchFull(queryClient, [queryKeys.activeTasks]);
          } else {
            await invalidateEventQueries(queryClient, event);
          }
          const active = queryClient
            .getQueryCache()
            .findAll({ queryKey: key, type: "active" });
          return (
            active.length > 0 &&
            active.every(({ state }) => state.dataUpdatedAt >= since)
          );
        }),
    );
    return results.every(Boolean);
  },
  onQueued: () => void checkConnectivity(),
  onAdopted: ({ draft }) => {
    if (draft) settleAdoptedDraft(draft);
  },
  onResolved: ({ kind }, { localId, id }) => {
    const keyOf =
      kind === "task.create" ? draftKeys.taskEdit : draftKeys.recordEdit;
    moveDraft(keyOf(localId), keyOf(id));
  },
  announce: (sentRequestId) => channel?.postMessage(sentRequestId),
});

export function startOutbox(userId: number): () => void {
  void recoverMovedDrafts(store.lookup).catch(() => undefined);
  if ("BroadcastChannel" in globalThis) {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = ({ data }: MessageEvent<string | undefined>) =>
      void outbox.reload(data);
  }
  const kick = () => outbox.kick();
  window.addEventListener("online", kick);
  window.addEventListener(CONNECTIVITY_RECOVERED_EVENT, kick);
  const stop = outbox.start(userId);
  return () => {
    stop();
    window.removeEventListener("online", kick);
    window.removeEventListener(CONNECTIVITY_RECOVERED_EVENT, kick);
    channel?.close();
    channel = undefined;
  };
}
