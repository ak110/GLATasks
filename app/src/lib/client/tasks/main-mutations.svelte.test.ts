import { render, screen } from "@testing-library/svelte";
import { QueryClient } from "@tanstack/svelte-query";
import { beforeEach, expect, it, vi } from "vitest";
import type { createMainMutations } from "./main-mutations.svelte.ts";
import Fixture from "./main-mutations.test-fixture.svelte";

const server = vi.hoisted(() => ({
  lists: new Map<number, "active" | "archived">(),
}));

// pyfltr: allow-comment — 差分（sinceあり）は更新日時の変わったタスクだけを返すため、リストの操作の後は空になる。
vi.mock("#lib/client/trpc.ts", () => ({
  tabId: "test-tab",
  trpc: {
    tasks: {
      listActive: {
        query: async ({ since }: { since?: string }) => ({
          mode: since ? "delta" : "full",
          serverTime: "2026-01-01T00:00:00.000Z",
          tasks: since
            ? []
            : [...server.lists]
                .filter(([, status]) => status === "active")
                .map(([listId]) => ({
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
      list: { query: async () => [] },
      archive: {
        mutate: async ({ listId }: { listId: number }) => {
          server.lists.set(listId, "archived");
        },
      },
      unarchive: {
        mutate: async ({ listId }: { listId: number }) => {
          server.lists.set(listId, "active");
        },
      },
      delete: {
        mutate: async ({ listId }: { listId: number }) => {
          server.lists.delete(listId);
        },
      },
    },
  },
}));

beforeEach(() => {
  server.lists = new Map([
    [1, "active"],
    [2, "active"],
    [3, "archived"],
  ]);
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
