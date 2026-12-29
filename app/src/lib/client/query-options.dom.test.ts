import type { RouterOutputs } from "#lib/client/trpc.ts";
import { QueryClient, QueryObserver } from "@tanstack/svelte-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  activeTasksOptions,
  archivedTasksOptions,
  queryKeys,
  searchOptions,
  timersOptions,
} from "./query-options.ts";
import { refetchFull } from "./query-refetch.ts";
import { eventQueryKeys, invalidateEventQueries } from "./query-sync.ts";
import { getServerOffset } from "./timers/time-sync.ts";

const { listTimers, listActiveTasks } = vi.hoisted(() => ({
  listTimers: vi.fn<() => Promise<RouterOutputs["timers"]["list"]>>(),
  listActiveTasks: vi.fn<() => Promise<RouterOutputs["tasks"]["listActive"]>>(),
}));
vi.mock("#lib/client/trpc.ts", () => ({
  trpc: {
    timers: { list: { query: listTimers } },
    tasks: { listActive: { query: listActiveTasks } },
  },
}));
vi.mock("#lib/client/sse/sse-subscribe.ts", () => ({
  subscribeOnMount: vi.fn(),
}));

afterEach(() => vi.restoreAllMocks());

describe("クエリーの取得と同期", () => {
  it("接続復旧の全件取り直しはデータを残したまま差分カーソルを外し、消えた行を除く", async () => {
    const client = new QueryClient();
    const existing = {
      _key: 1,
      id: 1,
      listId: 1,
      title: "残る",
      notes: "",
      status: "active" as const,
      kind: "normal" as const,
      tags: [],
      sortOrder: 0,
      updated: "2026-01-01T00:00:00.000Z",
      attachments: [],
    };
    const deleted = { ...existing, _key: 2, id: 2, title: "切断中に削除" };
    client.setQueryData(
      queryKeys.activeTasks,
      {
        tasks: [existing, deleted],
        serverTime: "2026-01-01T00:00:00.000Z",
      },
      { updatedAt: 1000 },
    );
    listActiveTasks.mockResolvedValue({
      mode: "full",
      tasks: [existing],
      serverTime: "2026-01-02T00:00:00.000Z",
    });
    await refetchFull(client);
    expect(client.getQueryState(queryKeys.activeTasks)?.dataUpdatedAt).toBe(
      1000,
    );
    expect(
      client.getQueryData<{ tasks: unknown[]; serverTime?: string }>(
        queryKeys.activeTasks,
      ),
    ).toEqual({
      tasks: [existing, deleted],
      serverTime: undefined,
    });
    await client.fetchQuery(activeTasksOptions(client));
    expect(listActiveTasks).toHaveBeenCalledWith({ since: undefined });
    expect(client.getQueryData(queryKeys.activeTasks)).toEqual({
      tasks: [existing],
      serverTime: "2026-01-02T00:00:00.000Z",
    });
    client.clear();
  });

  it("進行中の差分取得に全件取り直しが割り込んでも古い差分応答で起点が戻らない", async () => {
    const client = new QueryClient();
    const existing = {
      _key: 1,
      id: 1,
      listId: 1,
      title: "残る",
      notes: "",
      status: "active" as const,
      kind: "normal" as const,
      tags: [],
      sortOrder: 0,
      updated: "2026-01-01T00:00:00.000Z",
      attachments: [],
    };
    const deleted = { ...existing, _key: 2, id: 2, title: "切断中に削除" };
    client.setQueryData(queryKeys.activeTasks, {
      tasks: [existing, deleted],
      serverTime: "2026-01-01T00:00:00.000Z",
    });
    const deltaGate =
      Promise.withResolvers<RouterOutputs["tasks"]["listActive"]>();
    listActiveTasks
      .mockReturnValueOnce(deltaGate.promise)
      .mockResolvedValueOnce({
        mode: "full",
        tasks: [existing],
        serverTime: "2026-01-02T00:00:00.000Z",
      });
    const observer = new QueryObserver(client, activeTasksOptions(client));
    const unsubscribe = observer.subscribe(() => undefined);
    try {
      void client.invalidateQueries({ queryKey: queryKeys.activeTasks });
      await Promise.resolve();
      await refetchFull(client);
      deltaGate.resolve({
        mode: "delta",
        tasks: [],
        serverTime: "2026-01-01T12:00:00.000Z",
      });
      await vi.waitFor(() =>
        expect(client.getQueryData(queryKeys.activeTasks)).toEqual({
          tasks: [existing],
          serverTime: "2026-01-02T00:00:00.000Z",
        }),
      );
      expect(listActiveTasks).toHaveBeenNthCalledWith(2, { since: undefined });
    } finally {
      deltaGate.resolve({
        mode: "delta",
        tasks: [],
        serverTime: "2026-01-01T12:00:00.000Z",
      });
      unsubscribe();
      client.clear();
    }
  });

  it("すべてに広げた時は全件を取り直し、元の表示に戻っても同じ範囲の差分を重ねる", async () => {
    const client = new QueryClient();
    client.setQueryData(queryKeys.activeTasks, {
      tasks: [],
      serverTime: "2026-01-01T00:00:00.000Z",
    });
    const serverTime = "2026-01-02T00:00:00.000Z";
    listActiveTasks
      .mockResolvedValueOnce({ mode: "full", tasks: [], serverTime })
      .mockResolvedValueOnce({ mode: "delta", tasks: [], serverTime });
    await client.invalidateQueries();
    await client.fetchQuery(activeTasksOptions(client, () => 12));
    expect(listActiveTasks).toHaveBeenLastCalledWith({
      archiveListId: 12,
      since: undefined,
    });
    await client.invalidateQueries();
    await client.fetchQuery(activeTasksOptions(client));
    expect(listActiveTasks).toHaveBeenLastCalledWith({
      archiveListId: 12,
      since: serverTime,
    });
    client.clear();
  });

  it("すべての取得中に追加が失敗して消えた仮行を戻さない", async () => {
    const client = new QueryClient();
    const serverTime = "2026-01-02T00:00:00.000Z";
    client.setQueryData(queryKeys.activeTasks, {
      tasks: [{ id: -1 }],
      serverTime,
    });
    const gate = Promise.withResolvers<RouterOutputs["tasks"]["listActive"]>();
    listActiveTasks.mockReturnValueOnce(gate.promise);
    await client.invalidateQueries();
    const pending = client.fetchQuery(activeTasksOptions(client, () => 12));
    client.setQueryData(queryKeys.activeTasks, { tasks: [], serverTime });
    gate.resolve({ mode: "full", tasks: [], serverTime });
    expect((await pending).tasks).toEqual([]);
    client.clear();
  });

  it("リスト変更は保存先リストを参照する検索結果も再取得する", async () => {
    const client = new QueryClient();
    const invalidate = vi
      .spyOn(client, "invalidateQueries")
      .mockResolvedValue();
    await invalidateEventQueries(client, "lists:updated");
    expect(invalidate.mock.calls.map(([options]) => options?.queryKey)).toEqual(
      [["lists"], ["tasks"], ["search"]],
    );
    client.clear();
  });
  it.each([
    ["アーカイブ一覧", archivedTasksOptions(1, 1).queryKey],
    ["検索結果", searchOptions("語", "archived", 1, 0).queryKey],
  ])(
    "%sの初回ページ取得中の更新で旧応答をキャッシュしない",
    async (_label, queryKey) => {
      const client = new QueryClient();
      const old = Promise.withResolvers<string>();
      const queryFn = vi
        .fn<() => Promise<string>>()
        .mockReturnValueOnce(old.promise)
        .mockResolvedValueOnce("更新後");
      const observer = new QueryObserver(client, { queryKey, queryFn });
      const unsubscribe = observer.subscribe(() => undefined);
      try {
        expect(client.getQueryState(queryKey)?.fetchStatus).toBe("fetching");
        await invalidateEventQueries(client, "tasks:updated");
        old.resolve("更新前");
        expect(client.getQueryData(queryKey)).toBe("更新後");
      } finally {
        old.resolve("更新前");
        unsubscribe();
        client.clear();
      }
    },
  );

  it("タイマー取得の往復時間の中点でサーバー時刻を補正する", async () => {
    vi.spyOn(Date, "now").mockReturnValueOnce(1000).mockReturnValueOnce(1400);
    const result = { serverTime: new Date(2000).toISOString(), timers: [] };
    listTimers.mockResolvedValueOnce(result);
    expect(await timersOptions().queryFn()).toBe(result);
    expect(getServerOffset()).toBe(800);
  });

  it("タスク変更は一覧・検索を含めて再取得し、接続通知では再取得しない", async () => {
    const client = new QueryClient();
    const invalidate = vi
      .spyOn(client, "invalidateQueries")
      .mockResolvedValue();
    await invalidateEventQueries(client, "tasks:updated");
    expect(invalidate.mock.calls.map(([options]) => options?.queryKey)).toEqual(
      [["activeTasks"], ["tasks"], ["lists"], ["search"]],
    );
    expect(eventQueryKeys.connected).toEqual([]);
    expect(eventQueryKeys.heartbeat).toEqual([]);
  });
});
