import type { RouterOutputs } from "#lib/client/trpc.ts";
import { QueryObserver } from "@tanstack/svelte-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "#lib/client/query-client.ts";
import { activeTasksOptions, queryKeys } from "#lib/client/query-options.ts";
import type { ActiveTasksCache } from "#lib/client/tasks/task-cache.ts";
import {
  UNREACHABLE_RECHECK_INTERVAL_MS,
  stopConnectivityWatch,
} from "./connection-recovery.svelte.ts";

const { listActiveTasks } = vi.hoisted(() => ({
  listActiveTasks: vi.fn<() => Promise<RouterOutputs["tasks"]["listActive"]>>(),
}));
vi.mock("#lib/client/trpc.ts", () => ({
  trpc: { tasks: { listActive: { query: listActiveTasks } } },
}));

function task(
  id: number,
): RouterOutputs["tasks"]["listActive"]["tasks"][number] {
  return {
    id,
    title: `task-${id}`,
    notes: "",
    status: "active",
    kind: "normal",
    tags: [],
    attachments: [],
    listId: 1,
    sortOrder: id,
    updated: "2026-01-01T00:00:00.000Z",
  };
}

function healthResponse(): Response {
  return new Response('{"status":"ok"}', {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("通信が戻った時の取り直し", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    queryClient.clear();
  });

  afterEach(() => {
    stopConnectivityWatch();
    queryClient.clear();
    vi.unstubAllGlobals();
    vi.clearAllTimers();
    vi.useRealTimers();
    listActiveTasks.mockReset();
  });

  it("表示に戻った直後の取得が通信エラーで失敗しても、到達不能から健全に戻ると、通知なしで追加されたタスクを出す", async () => {
    let reachable = true;
    const healthFetch = vi.fn(async () => {
      if (!reachable) throw new TypeError("network error");
      return healthResponse();
    });
    vi.stubGlobal("fetch", healthFetch);

    listActiveTasks.mockResolvedValueOnce({
      mode: "full",
      tasks: [task(1)],
      serverTime: "2026-01-01T00:00:00.000Z",
    });
    const observer = new QueryObserver(
      queryClient,
      activeTasksOptions(queryClient),
    );
    const unsubscribe = observer.subscribe(() => undefined);
    try {
      await vi.waitFor(() =>
        expect(
          queryClient.getQueryData<ActiveTasksCache>(queryKeys.activeTasks)
            ?.tasks,
        ).toHaveLength(1),
      );

      reachable = false;
      listActiveTasks.mockRejectedValue(new TypeError("network error"));
      void queryClient.refetchQueries({ queryKey: queryKeys.activeTasks });
      await vi.advanceTimersByTimeAsync(1_000);
      await vi.waitFor(() => expect(healthFetch).toHaveBeenCalled());

      reachable = true;
      listActiveTasks.mockResolvedValue({
        mode: "delta",
        tasks: [task(2)],
        serverTime: "2026-01-01T00:00:10.000Z",
      });
      await vi.advanceTimersByTimeAsync(UNREACHABLE_RECHECK_INTERVAL_MS);

      await vi.waitFor(() =>
        expect(
          queryClient
            .getQueryData<ActiveTasksCache>(queryKeys.activeTasks)
            ?.tasks.map((t) => t.id),
        ).toEqual([1, 2]),
      );
    } finally {
      unsubscribe();
    }
  });
});
