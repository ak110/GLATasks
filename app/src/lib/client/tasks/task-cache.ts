import type { GetActiveTasksResult, TaskListItem } from "#lib/types.ts";
import { matchesShowType } from "#lib/show-type.ts";
import { getHeadSortOrder } from "#lib/task-order.ts";
import { splitNotes, splitTitle } from "#lib/text-split.ts";
import type { RouterInputs } from "#lib/client/trpc.ts";

export type ActiveTasksCache = Pick<GetActiveTasksResult, "serverTime"> & {
  tasks: TaskListItem[];
  archiveListId?: number;
};

let lastTempId = 0;

export function createTempTaskId(): number {
  lastTempId = Math.min(lastTempId - 1, -Date.now());
  return lastTempId;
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
  retainedIds?: ReadonlySet<number>,
): ActiveTasksCache {
  if (!prev) {
    return {
      tasks: response.tasks.map((task) => ({ ...task, _key: task.id })),
      serverTime: response.serverTime,
    };
  }

  const responseMap = new Map(response.tasks.map((t) => [t.id, t]));
  const prevIds = new Set(prev.tasks.map((t) => t.id));

  const merged = prev.tasks
    .filter(
      (t) =>
        response.mode === "delta" ||
        responseMap.has(t.id) ||
        pendingTaskIds.has(t.id) ||
        retainedIds?.has(t.id) ||
        isTempTaskId(t.id),
    )
    .map((t) => {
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

function headOfList(tasks: readonly TaskListItem[], listId: number): number {
  return getHeadSortOrder(
    tasks
      .filter((task) => task.listId === listId)
      .map((task) => task.sortOrder),
  );
}

export function applyTaskCreate(
  tasks: readonly TaskListItem[],
  { listId, text, tags, kind }: RouterInputs["tasks"]["create"],
  id: number,
  key = id,
  afterId?: number,
): TaskListItem[] {
  const content = { listId, title: splitTitle(text), notes: splitNotes(text) };
  return [
    ...tasks,
    {
      _key: key,
      ...(afterId !== undefined && { _added: { afterId, ...content } }),
      id,
      ...content,
      status: "active",
      kind: kind ?? "normal",
      tags: tags ?? [],
      sortOrder: headOfList(tasks, listId),
      updated: new Date().toISOString(),
      attachments: [],
    },
  ];
}

// pyfltr: allow-comment — 追加の応答より先に、取り直しが同じタスクを届けることがある。仮の行がある間は、追加の後にできた同じ内容の行を隠して1行に見せる。
// pyfltr: allow-comment — 届いた行が自分の追加か、別の端末の同じ内容の追加かは応答まで分からないため、仮の行は置き換えない。
// pyfltr: allow-comment — `createdBy`（この端末の追加で決まった実際のIDから、その仮のIDへの対応）で別の仮の行の追加と分かる行は、同じ内容でも隠さない。
export function hideUnconfirmedDuplicates(
  tasks: readonly TaskListItem[],
  createdBy: ReadonlyMap<number, number> = new Map(),
): TaskListItem[] {
  const hidden = new Set<TaskListItem>();
  for (const { id, _added: added } of tasks) {
    if (!isTempTaskId(id) || !added) continue;
    const duplicate = tasks.find(
      (task) =>
        task.id > added.afterId &&
        !isTempTaskId(task._key) &&
        (createdBy.get(task.id) ?? id) === id &&
        !hidden.has(task) &&
        task.status !== "archived" &&
        task.listId === added.listId &&
        task.title === added.title &&
        task.notes === added.notes,
    );
    if (duplicate) hidden.add(duplicate);
  }
  return tasks.filter((task) => !hidden.has(task));
}

// pyfltr: allow-comment — 追加の応答より先に、別の取り直しが同じタスクを届けることがある。仮の行と届いた行を1行にまとめる。
export function confirmTaskCreate(
  tasks: readonly TaskListItem[],
  localId: number,
  id: number,
): TaskListItem[] {
  const local = tasks.find((task) => task.id === localId);
  if (!local) return [...tasks];
  const fetched = tasks.find((task) => task.id === id);
  const confirmed = { ...(fetched ?? local), id, _key: local._key };
  return tasks.flatMap((task) =>
    task === local ? [confirmed] : task === fetched ? [] : [task],
  );
}

export function applyTaskUpdate(
  tasks: readonly TaskListItem[],
  input: RouterInputs["tasks"]["update"],
): TaskListItem[] {
  const { text, status, tags, kind, moveTo, keepOrder } = input;
  const toHead =
    text !== undefined && keepOrder !== true ? true : moveTo !== undefined;
  const sortOrder = toHead
    ? headOfList(tasks, moveTo ?? input.listId)
    : undefined;
  return tasks.map((task) =>
    task.id !== input.taskId
      ? task
      : {
          ...task,
          ...(text !== undefined && {
            title: splitTitle(text),
            notes: splitNotes(text),
          }),
          ...(status !== undefined && { status }),
          ...(tags !== undefined && { tags }),
          ...(kind !== undefined && { kind }),
          ...(moveTo !== undefined && { listId: moveTo }),
          ...(sortOrder !== undefined && { sortOrder }),
          updated: new Date().toISOString(),
        },
  );
}
