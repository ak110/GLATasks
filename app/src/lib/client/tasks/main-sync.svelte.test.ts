import { QueryClient } from "@tanstack/svelte-query";
import { flushSync } from "svelte";
import { SvelteMap } from "svelte/reactivity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "#lib/client/query-options.ts";
import { createMainState } from "./main-state.svelte.ts";
import type { TaskListItem } from "#lib/types.ts";
import type { OutboxEntry } from "#lib/client/outbox/outbox.svelte.ts";

const mocks = vi.hoisted(() => ({
  handlers: {} as Record<
    string,
    { handler: (e: MessageEvent) => void; fallback: () => Promise<void> }
  >,
  invalidate: vi.fn(),
  entries: [] as OutboxEntry[],
  createdTasks: new Map<number, number>(),
}));

vi.mock("#lib/client/sse/sse-subscribe.ts", () => ({
  subscribeOnMount: (
    map: Record<
      string,
      { handler: (e: MessageEvent) => void; fallback: () => Promise<void> }
    >,
  ) => {
    mocks.handlers = map;
  },
}));
vi.mock("#lib/client/query-sync.ts", () => ({
  invalidateEventQueries: (...args: unknown[]) => mocks.invalidate(...args),
}));
vi.mock("#lib/client/outbox/index.ts", () => ({
  outbox: {
    get entries() {
      return mocks.entries;
    },
    get createdTasks() {
      return mocks.createdTasks;
    },
  },
}));
vi.mock("#lib/client/trpc.ts", () => ({ tabId: "own-tab" }));

import { subscribeMainSync } from "./main-sync.svelte.ts";

function makeTask(
  id: number,
  title: string,
  status: TaskListItem["status"] = "active",
): TaskListItem {
  return {
    _key: id,
    id,
    listId: 1,
    title,
    notes: "",
    status,
    kind: "normal",
    tags: [],
    sortOrder: 0,
    updated: "2026-01-01T00:00:00.000Z",
    attachments: [],
  };
}

beforeEach(() => {
  mocks.handlers = {};
  mocks.invalidate.mockReset();
  mocks.entries = [];
  mocks.createdTasks = new SvelteMap();
});

describe("他端末更新の印の判定", () => {
  let cleanup: () => void;
  let client: QueryClient;
  let state: ReturnType<typeof createMainState>;

  beforeEach(() => {
    client = new QueryClient();
    state = createMainState();
    cleanup = $effect.root(() => {
      subscribeMainSync(client, state, async () => {});
    });
  });

  afterEach(() => {
    cleanup();
    client.clear();
  });

  it("同じタブの編集と追加も取り直し、別タブの変更だけに印を付ける", async () => {
    const { handler } = mocks.handlers["tasks:updated"];
    client.setQueryData(queryKeys.activeTasks, {
      tasks: [makeTask(1, "元")],
      serverTime: "2026-01-01T00:00:00.000Z",
    });

    const own = {
      tasks: [makeTask(1, "編集"), makeTask(2, "追加")],
      serverTime: "2026-01-01T00:00:01.000Z",
    };
    mocks.invalidate.mockImplementationOnce(async () => {
      client.setQueryData(queryKeys.activeTasks, own);
    });
    handler(new MessageEvent("tasks:updated", { data: "own-tab" }));
    await vi.waitFor(() =>
      expect(client.getQueryData(queryKeys.activeTasks)).toEqual(own),
    );
    expect([...state.updatedTaskIds]).toEqual([]);

    mocks.invalidate.mockImplementationOnce(async () => {
      client.setQueryData(queryKeys.activeTasks, {
        tasks: [...own.tasks, makeTask(3, "別タブ")],
        serverTime: "2026-01-01T00:00:02.000Z",
      });
    });
    handler(new MessageEvent("tasks:updated", { data: "other-tab" }));
    await vi.waitFor(() => expect([...state.updatedTaskIds]).toEqual([3]));
  });

  it("自分の更新が保存前でも保存後でも、他端末の通知で自分の行に印を付けず他端末の行だけ印を付ける", async () => {
    const baseTask = makeTask(1, "元", "active");
    const otherTask = makeTask(2, "他端末の新規", "active");
    client.setQueryData(queryKeys.activeTasks, {
      tasks: [baseTask],
      serverTime: "2026-01-01T00:00:00.000Z",
    });

    mocks.entries = [
      {
        operation: {
          kind: "task.update",
          target: 1,
          input: { listId: 1, status: "completed" },
          base: { text: "元", status: "active", tags: [], kind: "normal" },
          requestId: "r1",
          userId: 1,
          createdAt: "2026-01-01T00:00:00.000Z",
          state: "sending",
          attempts: 0,
        },
      },
    ];

    mocks.invalidate.mockImplementationOnce(async () => {
      client.setQueryData(queryKeys.activeTasks, {
        tasks: [baseTask, otherTask],
        serverTime: "2026-01-01T00:00:01.000Z",
      });
    });
    await mocks.handlers["tasks:updated"].fallback();
    expect([...state.updatedTaskIds]).toEqual([2]);

    state.updatedTaskIds.clear();
    mocks.invalidate.mockImplementationOnce(async () => {
      client.setQueryData(queryKeys.activeTasks, {
        tasks: [makeTask(1, "元", "completed"), otherTask, makeTask(3, "別")],
        serverTime: "2026-01-01T00:00:02.000Z",
      });
    });
    await mocks.handlers["tasks:updated"].fallback();
    expect([...state.updatedTaskIds]).toEqual([3]);
  });

  it.each(["別タブ通知", "定期取得", "定期取得中に追加"])(
    "追加の応答より一覧が先に届いても同じ本文の他端末の行だけに印を残す（%s）",
    async (source) => {
      const entries: OutboxEntry[] = [
        {
          operation: {
            kind: "task.create",
            localId: -1,
            input: { listId: 1, text: "同じ本文" },
            requestId: "r3",
            userId: 1,
            createdAt: "2026-01-01T00:00:00.000Z",
            state: "sending",
            attempts: 0,
          },
        },
        {
          operation: {
            kind: "task.update",
            target: -1,
            input: { listId: 1, status: "completed" },
            base: {
              text: "同じ本文",
              status: "active",
              tags: [],
              kind: "normal",
            },
            requestId: "r4",
            userId: 1,
            createdAt: "2026-01-01T00:00:00.000Z",
            state: "queued",
            attempts: 0,
          },
        },
      ];
      if (source !== "定期取得中に追加") mocks.entries = entries;
      mocks.invalidate.mockImplementationOnce(async () => {
        mocks.entries = entries;
        client.setQueryData(queryKeys.activeTasks, {
          tasks: [makeTask(10, "同じ本文"), makeTask(20, "同じ本文")],
          serverTime: "2026-01-01T00:00:01.000Z",
        });
      });
      const sync = mocks.handlers["tasks:updated"];
      if (source !== "別タブ通知") await sync.fallback();
      else
        sync.handler(new MessageEvent("tasks:updated", { data: "other-tab" }));
      await vi.waitFor(() => expect(state.updatedTaskIds.has(10)).toBe(true));
      mocks.createdTasks.set(20, -1);
      flushSync();
      expect([...state.updatedTaskIds]).toEqual([10]);
    },
  );

  it("自分の追加が保存前でも保存後でも、他端末の通知で自分の行に印を付けず他端末の行だけ印を付ける", async () => {
    client.setQueryData(queryKeys.activeTasks, {
      tasks: [],
      serverTime: "2026-01-01T00:00:00.000Z",
    });

    mocks.entries = [
      {
        operation: {
          kind: "task.create",
          localId: -1,
          input: { listId: 1, text: "自分の追加" },
          requestId: "r2",
          userId: 1,
          createdAt: "2026-01-01T00:00:00.000Z",
          state: "sending",
          attempts: 0,
        },
      },
    ];

    mocks.invalidate.mockImplementationOnce(async () => {
      client.setQueryData(queryKeys.activeTasks, {
        tasks: [makeTask(10, "他端末の追加")],
        serverTime: "2026-01-01T00:00:01.000Z",
      });
    });
    await mocks.handlers["tasks:updated"].fallback();
    expect([...state.updatedTaskIds]).toEqual([10]);

    state.updatedTaskIds.clear();
    mocks.createdTasks.set(20, -1);
    mocks.entries = [{ ...mocks.entries[0], sentId: 20 }];
    mocks.invalidate.mockImplementationOnce(async () => {
      client.setQueryData(queryKeys.activeTasks, {
        tasks: [
          makeTask(10, "他端末の追加"),
          makeTask(20, "自分の追加"),
          makeTask(30, "他端末の追加2"),
        ],
        serverTime: "2026-01-01T00:00:02.000Z",
      });
    });
    await mocks.handlers["tasks:updated"].fallback();
    expect([...state.updatedTaskIds]).toEqual([30]);

    state.updatedTaskIds.clear();
    client.setQueryData(queryKeys.activeTasks, {
      tasks: [makeTask(20, "自分の追加", "completed")],
      serverTime: "2026-01-01T00:00:03.000Z",
    });
    mocks.invalidate.mockImplementationOnce(async () => {
      client.setQueryData(queryKeys.activeTasks, {
        tasks: [makeTask(20, "自分の追加", "active")],
        serverTime: "2026-01-01T00:00:04.000Z",
      });
    });
    await mocks.handlers["tasks:updated"].fallback();
    expect([...state.updatedTaskIds]).toEqual([20]);
  });
});
