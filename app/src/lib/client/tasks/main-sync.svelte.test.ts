import { QueryClient } from "@tanstack/svelte-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
  mocks.createdTasks = new Map();
});

describe("他端末更新の印の判定", () => {
  it("同じタブの編集と追加も取り直し、別タブの変更だけに印を付ける", async () => {
    const client = new QueryClient();
    const state = createMainState();
    subscribeMainSync(client, state, async () => {});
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
    client.clear();
  });

  it("自分の更新が保存前でも保存後でも、他端末の通知で自分の行に印を付けず他端末の行だけ印を付ける", async () => {
    const client = new QueryClient();
    const state = createMainState();
    subscribeMainSync(client, state, async () => {});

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
    client.clear();
  });

  it("自分の追加が保存前でも保存後でも、他端末の通知で自分の行に印を付けず他端末の行だけ印を付ける", async () => {
    const client = new QueryClient();
    const state = createMainState();
    subscribeMainSync(client, state, async () => {});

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
    client.clear();
  });
});
