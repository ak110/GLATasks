import type { GetActiveTasksResult, TaskListItem } from "#lib/types.ts";
import { matchesShowType } from "#lib/show-type.ts";

export type ActiveTasksCache = Pick<GetActiveTasksResult, "serverTime"> & {
  tasks: TaskListItem[];
};

export function createTempTaskId(): number {
  return -Date.now();
}

export function isTempTaskId(id: number): boolean {
  return id <= 0;
}

const writing = new Map<number, number>();

export function writingTaskIds(): ReadonlySet<number> {
  return new Set(writing.keys());
}

// pyfltr: allow-comment — サーバーへの書き込みが確定するまで、差分取得が返す確定前の値で楽観的な表示を上書きしない。
// pyfltr: allow-comment — 確定後の取り直し（onSuccess・onSettled）は対象から外れ、最新の値を反映する。
export async function trackTaskWrite<T>(
  taskIds: readonly number[],
  write: () => Promise<T>,
): Promise<T> {
  for (const id of taskIds) writing.set(id, (writing.get(id) ?? 0) + 1);
  try {
    return await write();
  } finally {
    for (const id of taskIds) {
      const count = (writing.get(id) ?? 1) - 1;
      if (count > 0) writing.set(id, count);
      else writing.delete(id);
    }
  }
}

export function rewindServerTime(
  cache: ActiveTasksCache | undefined,
  to: string,
): ActiveTasksCache | undefined {
  if (!cache || Date.parse(to) >= Date.parse(cache.serverTime)) return cache;
  return { ...cache, serverTime: to };
}

export function mergeActiveTasks(
  prev: ActiveTasksCache | undefined,
  response: GetActiveTasksResult,
  pendingTaskIds: ReadonlySet<number> = new Set(),
): ActiveTasksCache {
  if (!prev || response.mode === "full") {
    return {
      tasks: response.tasks.map((task) => ({ ...task, _key: task.id })),
      serverTime: response.serverTime,
    };
  }

  const responseMap = new Map(response.tasks.map((t) => [t.id, t]));
  const prevIds = new Set(prev.tasks.map((t) => t.id));

  const merged = prev.tasks.map((t) => {
    const updated = responseMap.get(t.id);
    return updated && !pendingTaskIds.has(t.id)
      ? { ...updated, _key: t._key }
      : t;
  });

  for (const t of response.tasks) {
    if (!prevIds.has(t.id)) {
      merged.push({ ...t, _key: t.id });
    }
  }

  return { tasks: merged, serverTime: response.serverTime };
}

export function sortByTaskOrder(tasks: TaskListItem[]): TaskListItem[] {
  return [...tasks].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.id - b.id;
  });
}

export function filterByList(
  tasks: TaskListItem[],
  listId: number,
  showType: "active" | "archived" | "all",
): TaskListItem[] {
  return tasks.filter((t) => {
    if (t.listId !== listId) return false;
    return matchesShowType(t.status, showType);
  });
}
