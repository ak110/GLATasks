import { SvelteMap } from "svelte/reactivity";
import { queryKeys } from "#lib/client/query-options.ts";
import { invalidateEventQueries } from "#lib/client/query-sync.ts";
import type { QueryClient } from "@tanstack/svelte-query";
import { tabId, type RouterOutputs } from "#lib/client/trpc.ts";
import { subscribeOnMount } from "#lib/client/sse/sse-subscribe.ts";
import { SSE_EVENTS } from "#lib/sse-events.ts";
import { debugLog } from "#lib/client/debug-log.ts";
import { outbox } from "#lib/client/outbox/index.ts";
import { overlayTasks } from "#lib/client/outbox/overlay.ts";
import type { ActiveTasksCache } from "#lib/client/tasks/task-cache.ts";
import { splitTitle, splitNotes } from "#lib/text-split.ts";
import type { MainState } from "./main-state.svelte.ts";

export function subscribeMainSync(
  queryClient: QueryClient,
  state: MainState,
  resetActiveTasks: () => Promise<void>,
) {
  async function syncLists(): Promise<void> {
    debugLog("sync", "lists");
    const prevLists =
      queryClient.getQueryData<RouterOutputs["lists"]["list"]>(
        queryKeys.list(state.showType),
      ) ?? [];
    const prevKey = JSON.stringify(
      prevLists.map((l) => `${l.id}:${l.status}`).sort(),
    );
    await invalidateEventQueries(queryClient, SSE_EVENTS.listsUpdated);
    const newLists =
      queryClient.getQueryData<RouterOutputs["lists"]["list"]>(
        queryKeys.list(state.showType),
      ) ?? [];
    const newKey = JSON.stringify(
      newLists.map((l) => `${l.id}:${l.status}`).sort(),
    );
    if (prevKey !== newKey) {
      debugLog("sync", "lists-reset-cache");
      await resetActiveTasks();
    }
  }

  // pyfltr: allow-comment — 追加の応答より再取得が先に届いたときは、同じ内容の行のうち、確定IDで自分の追加と分かった行だけ印を外す。
  const pendingCreates = new SvelteMap<number, number[]>();
  $effect(() => {
    for (const [id, candidates] of pendingCreates) {
      const localId = outbox.createdTasks.get(id);
      if (localId !== undefined && candidates.includes(localId)) {
        state.updatedTaskIds.delete(id);
      }
      if (
        localId !== undefined ||
        !outbox.entries.some(
          ({ operation, sentId }) =>
            operation.kind === "task.create" &&
            sentId === undefined &&
            candidates.includes(operation.localId),
        )
      )
        pendingCreates.delete(id);
    }
  });

  async function syncTasks(fromOwnTab: boolean): Promise<void> {
    debugLog("sync", "tasks", { fromOwnTab });
    if (fromOwnTab) {
      return invalidateEventQueries(queryClient, SSE_EVENTS.tasksUpdated);
    }
    const oldCache = queryClient.getQueryData<ActiveTasksCache>(
      queryKeys.activeTasks,
    );
    const keyOf = (t: { title: string; notes: string; status: string }) =>
      `${t.title}\0${t.notes}\0${t.status}`;
    const rawOldMap = new SvelteMap(
      (oldCache?.tasks ?? []).map((t) => [t.id, keyOf(t)]),
    );
    const oldEntries = outbox.entries;
    const overlayRows = overlayTasks(
      oldCache?.tasks ?? [],
      oldEntries,
      outbox.createdTasks,
    ).rows;
    const overlayOldMap = new SvelteMap(
      overlayRows.map((t) => [t.id, keyOf(t)]),
    );
    const overlayOldByKey = new SvelteMap(
      overlayRows.map((t) => [t._key, keyOf(t)]),
    );
    await invalidateEventQueries(queryClient, SSE_EVENTS.tasksUpdated);
    const pendingKeys = new SvelteMap<number, string>();
    for (const { operation } of [...oldEntries, ...outbox.entries]) {
      if (
        operation.kind !== "task.create" ||
        operation.state === "failed" ||
        pendingKeys.has(operation.localId)
      )
        continue;
      const { text } = operation.input;
      pendingKeys.set(
        operation.localId,
        keyOf({
          title: splitTitle(text),
          notes: splitNotes(text),
          status: "active",
        }),
      );
    }
    const newCache = queryClient.getQueryData<ActiveTasksCache>(
      queryKeys.activeTasks,
    );
    for (const task of newCache?.tasks ?? []) {
      const newKey = keyOf(task);
      const createdLocalId = outbox.createdTasks.get(task.id);
      const matchesRaw = rawOldMap.get(task.id) === newKey;
      const matchesOverlay =
        overlayOldMap.get(task.id) === newKey ||
        (!rawOldMap.has(task.id) &&
          createdLocalId !== undefined &&
          (overlayOldByKey.get(createdLocalId) === newKey ||
            pendingKeys.get(createdLocalId) === newKey));
      if (!matchesRaw && !matchesOverlay) {
        pendingCreates.delete(task.id);
        if (
          pendingKeys.size &&
          createdLocalId === undefined &&
          !rawOldMap.has(task.id)
        ) {
          const candidates = [...pendingKeys.keys()].filter(
            (id) =>
              pendingKeys.get(id) === newKey ||
              overlayOldByKey.get(id) === newKey,
          );
          if (candidates.length) pendingCreates.set(task.id, candidates);
        }
        state.updatedTaskIds.add(task.id);
      }
    }
  }

  async function syncSchedules(): Promise<void> {
    debugLog("sync", "schedules");
    await invalidateEventQueries(queryClient, SSE_EVENTS.schedulesUpdated);
  }

  subscribeOnMount({
    [SSE_EVENTS.listsUpdated]: {
      handler: () => {
        void syncLists();
      },
      fallback: syncLists,
    },
    [SSE_EVENTS.tasksUpdated]: {
      handler: (e) => {
        const fromOwnTab = e.data === tabId;
        debugLog("sync", "tasks-received", {
          fromOwnTab,
          sourceTabId: e.data,
        });
        void syncTasks(fromOwnTab);
      },
      fallback: () => syncTasks(false),
    },
    [SSE_EVENTS.schedulesUpdated]: {
      handler: () => {
        void syncSchedules();
      },
      fallback: syncSchedules,
    },
  });
}
