import type { TaskListItem } from "#lib/types.ts";

export function makeTask(overrides: Partial<TaskListItem> = {}): TaskListItem {
  const id = overrides.id ?? 1;
  return {
    _key: id,
    id,
    listId: 1,
    title: "テストタスク",
    notes: "",
    status: "active",
    kind: "normal",
    tags: [],
    sortOrder: 0,
    updated: "2024-01-01T00:00:00.000Z",
    attachments: [],
    ...overrides,
  };
}
