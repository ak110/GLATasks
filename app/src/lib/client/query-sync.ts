import type { QueryClient, QueryKey } from "@tanstack/svelte-query";
import { SSE_EVENTS, type SseEventName } from "#lib/sse-events.ts";
import { subscribeOnMount } from "#lib/client/sse/sse-subscribe.ts";
import { subscribe } from "#lib/client/sse/sse-client.ts";
import { queryKeys } from "./query-options.ts";
import { refetchLatest } from "./query-refetch.ts";

export const eventQueryKeys: Record<
  SseEventName | "connected" | "heartbeat",
  readonly QueryKey[]
> = {
  [SSE_EVENTS.listsUpdated]: [
    queryKeys.lists,
    queryKeys.tasks,
    queryKeys.search,
  ],
  [SSE_EVENTS.tasksUpdated]: [
    queryKeys.activeTasks,
    queryKeys.tasks,
    queryKeys.lists,
    queryKeys.search,
  ],
  [SSE_EVENTS.schedulesUpdated]: [queryKeys.schedules],
  [SSE_EVENTS.timersUpdated]: [queryKeys.timers],
  [SSE_EVENTS.caloriesUpdated]: [queryKeys.calories],
  [SSE_EVENTS.passkeysUpdated]: [queryKeys.passkeys],
  [SSE_EVENTS.usersPreferencesUpdated]: [
    queryKeys.preferences,
    queryKeys.calorieSummary,
  ],
  [SSE_EVENTS.reset]: [],
  connected: [],
  heartbeat: [],
};

export async function invalidateEventQueries(
  client: QueryClient,
  event: SseEventName,
): Promise<void> {
  await refetchLatest(client, eventQueryKeys[event]);
}

// pyfltr: allow-comment — 表示していない画面は通知を購読しないため、次に開いた時に取り直すよう、使われていないキャッシュを古いものとして扱う。
// pyfltr: allow-comment — リストの状態の変更は差分の取得に現れないため、タスク一覧は捨てて全件を取り直す。
export function subscribeHiddenQueries(client: QueryClient): () => void {
  const events = Object.values(SSE_EVENTS).filter(
    (event) => eventQueryKeys[event].length > 0,
  );
  const unsubscribes = events.map((event) =>
    subscribe(event, () => {
      for (const queryKey of eventQueryKeys[event]) {
        void client.invalidateQueries({
          queryKey,
          type: "inactive",
          refetchType: "none",
        });
      }
      if (event === SSE_EVENTS.listsUpdated) {
        client.removeQueries({
          queryKey: queryKeys.activeTasks,
          type: "inactive",
        });
      }
    }),
  );
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}

export function subscribeQueryEvents(
  client: QueryClient,
  events: readonly SseEventName[],
) {
  subscribeOnMount(
    Object.fromEntries(
      events.map((event) => {
        const invalidate = () => invalidateEventQueries(client, event);
        return [event, { handler: invalidate, fallback: invalidate }];
      }),
    ),
  );
}
