import type { RouterOutputs } from "#lib/client/trpc.ts";
import { render, screen } from "@testing-library/svelte";
import { QueryClient } from "@tanstack/svelte-query";
import { beforeEach, expect, it, vi } from "vitest";
import type { createMainMutations } from "./main-mutations.svelte.ts";
import Fixture from "./main-mutations.test-fixture.svelte";
import { refetchFull } from "#lib/client/query-refetch.ts";
import { invalidateEventQueries } from "#lib/client/query-sync.ts";
import type { OutboxEntry } from "#lib/client/outbox/outbox.svelte.ts";

type ActiveTasks = RouterOutputs["tasks"]["listActive"];
const server = vi.hoisted(() => ({
  lists: new Map<number, "active" | "archived">(),
  entries: [] as OutboxEntry[],
}));

vi.mock("#lib/client/outbox/index.ts", () => ({
  outbox: {
    get entries() {
      return server.entries;
    },
  },
}));

// pyfltr: allow-comment — 差分（sinceあり）は更新日時の変わったタスクだけを返すため、リストの操作の後は空になる。
vi.mock("#lib/client/trpc.ts", () => ({
  tabId: "test-tab",
  trpc: {
    tasks: {
      listActive: {
        query: async ({ since }: { since?: string }): Promise<ActiveTasks> => ({
          mode: since ? "delta" : "full",
          serverTime: "2026-01-01T00:00:00.000Z",
          tasks: since
            ? []
            : [...server.lists]
                .filter(([, status]) => status === "active")
                .map(([listId]): ActiveTasks["tasks"][number] => ({
                  id: listId * 10,
                  listId,
                  title: `リスト${listId}のタスク`,
                  notes: "",
                  status: "active",
                  kind: "normal",
                  tags: [],
                  attachments: [],
                  sortOrder: 0,
                  updated: "2025-12-01T00:00:00.000Z",
                })),
        }),
      },
    },
    lists: {
      list: { query: async (): Promise<RouterOutputs["lists"]["list"]> => [] },
      archive: {
        mutate: async ({
          listId,
        }: {
          listId: number;
        }): Promise<RouterOutputs["lists"]["archive"]> => {
          server.lists.set(listId, "archived");
          return { success: true };
        },
      },
      unarchive: {
        mutate: async ({
          listId,
        }: {
          listId: number;
        }): Promise<RouterOutputs["lists"]["unarchive"]> => {
          server.lists.set(listId, "active");
          return { success: true };
        },
      },
      delete: {
        mutate: async ({
          listId,
        }: {
          listId: number;
        }): Promise<RouterOutputs["lists"]["delete"]> => {
          server.lists.delete(listId);
          return { success: true };
        },
      },
    },
  },
}));

beforeEach(() => {
  server.entries = [];
  server.lists = new Map([
    [1, "active"],
    [2, "active"],
    [3, "archived"],
  ]);
});

it("全件から外れた行は再送が済むまで残し、確定後は古い差分に頼らず取り除く", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(Fixture, { client, onready: () => {} });
  const title = "リスト2のタスク";
  await screen.findByText(title);
  const entry: OutboxEntry = {
    operation: {
      kind: "task.update",
      target: 20,
      input: { listId: 2, text: "変更" },
      base: { text: title, status: "active", tags: [], kind: "normal" },
      state: "queued",
      attempts: 0,
      userId: 1,
      requestId: "request",
      createdAt: "2025-12-01T00:00:00.000Z",
    },
  };
  server.entries = [entry];
  server.lists.set(2, "archived");
  await refetchFull(client);
  expect(screen.getByText(title)).toBeInTheDocument();
  entry.sentId = 20;
  await invalidateEventQueries(client, "tasks:updated");
  await vi.waitFor(() =>
    expect(screen.queryByText(title)).not.toBeInTheDocument(),
  );
  expect(screen.getByText("リスト1のタスク")).toBeInTheDocument();
});

it.each([
  {
    label: "アーカイブ解除",
    operation: "unarchiveListMutation",
    listId: 3,
    expected: ["リスト1のタスク", "リスト2のタスク", "リスト3のタスク"],
  },
  {
    label: "アーカイブ",
    operation: "archiveListMutation",
    listId: 2,
    expected: ["リスト1のタスク"],
  },
  {
    label: "削除",
    operation: "deleteListMutation",
    listId: 2,
    expected: ["リスト1のタスク"],
  },
] as const)(
  "リストの操作が終わると、更新通知を待たずにタスク一覧がそろう（$label）",
  async ({ operation, listId, expected }) => {
    let mutations!: ReturnType<typeof createMainMutations>;
    render(Fixture, {
      client: new QueryClient({
        defaultOptions: { queries: { retry: false } },
      }),
      onready: (created: typeof mutations) => (mutations = created),
    });
    await screen.findByText("リスト2のタスク");

    await mutations[operation].mutateAsync(listId);

    await vi.waitFor(() =>
      expect(
        screen.getAllByRole("listitem").map((item) => item.textContent),
      ).toEqual(expected),
    );
  },
);
