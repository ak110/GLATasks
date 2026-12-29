import type { RouterOutputs } from "#lib/client/trpc.ts";
import { QueryClient, QueryObserver } from "@tanstack/svelte-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ActiveTasksCache } from "#lib/client/tasks/task-cache.ts";
import { activeTasksOptions, listsOptions } from "./query-options.ts";
import { subscribeHiddenQueries } from "./query-sync.ts";

type ActiveTasks = RouterOutputs["tasks"]["listActive"];
const server = vi.hoisted(() => ({
  activeLists: [] as number[],
  handlers: new Map<string, () => void>(),
}));

// pyfltr: allow-comment — 差分（sinceあり）は更新日時の変わったタスクだけを返すため、リストの操作の後は空になる。
vi.mock("#lib/client/trpc.ts", () => ({
  trpc: {
    tasks: {
      listActive: {
        query: async ({ since }: { since?: string }): Promise<ActiveTasks> => ({
          mode: since ? "delta" : "full",
          serverTime: "2026-01-01T00:00:00.000Z",
          tasks: since
            ? []
            : server.activeLists.map((id): ActiveTasks["tasks"][number] => ({
                id,
                listId: id,
                title: `task-${id}`,
                notes: "",
                status: "active",
                kind: "normal",
                tags: [],
                attachments: [],
                sortOrder: id,
                updated: "2025-12-01T00:00:00.000Z",
              })),
        }),
      },
    },
    lists: {
      list: {
        query: async (): Promise<RouterOutputs["lists"]["list"]> =>
          server.activeLists.map(
            (id): RouterOutputs["lists"]["list"][number] => ({
              id,
              title: `list-${id}`,
              sortOrder: id,
              lastUpdated: "2025-12-01T00:00:00.000Z",
              status: "active",
              todoCount: 1,
            }),
          ),
      },
    },
  },
}));
vi.mock("#lib/client/sse/sse-client.ts", () => ({
  subscribe: (event: string, handler: () => void) => {
    server.handlers.set(event, handler);
    return () => server.handlers.delete(event);
  },
}));
vi.mock("#lib/client/sse/sse-subscribe.ts", () => ({
  subscribeOnMount: vi.fn(),
}));

let client: QueryClient;
let unsubscribe: () => void;
beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { staleTime: 5 * 60 * 1000 } },
  });
  unsubscribe = subscribeHiddenQueries(client);
});
afterEach(() => {
  unsubscribe();
  client.clear();
  expect(server.handlers.size).toBe(0);
});

function openTasksPage() {
  const tasks = new QueryObserver<ActiveTasksCache>(
    client,
    activeTasksOptions(client),
  );
  const lists = new QueryObserver(client, listsOptions("active"));
  const closes = [tasks.subscribe(() => {}), lists.subscribe(() => {})];
  return {
    shown: () => ({
      tasks: tasks.getCurrentResult().data?.tasks.map(({ id }) => id),
      lists: lists.getCurrentResult().data?.map(({ id }) => id),
    }),
    close: () => closes.forEach((close) => close()),
  };
}

it.each([
  { label: "アーカイブ解除", before: [1], after: [1, 2] },
  { label: "アーカイブ・削除", before: [1, 2], after: [1] },
])(
  "別の画面を開いている間に変わったリストのタスクも、タスク画面へ戻るとそろう（$label）",
  async ({ before, after }) => {
    server.activeLists = before;
    const first = openTasksPage();
    await vi.waitFor(() =>
      expect(first.shown()).toEqual({ tasks: before, lists: before }),
    );
    first.close();

    server.activeLists = after;
    server.handlers.get("lists:updated")!();

    const second = openTasksPage();
    await vi.waitFor(() =>
      expect(second.shown()).toEqual({ tasks: after, lists: after }),
    );
    second.close();
  },
);

it("表示中のタスク一覧は、通知を受けても消さない", async () => {
  server.activeLists = [1];
  const page = openTasksPage();
  await vi.waitFor(() =>
    expect(page.shown()).toEqual({ tasks: [1], lists: [1] }),
  );
  server.handlers.get("lists:updated")!();
  expect(page.shown()).toEqual({ tasks: [1], lists: [1] });
  page.close();
});
