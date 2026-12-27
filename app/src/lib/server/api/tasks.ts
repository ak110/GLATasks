import { ApiError } from "../api-errors";

import {
  and,
  asc,
  count,
  sql,
  eq,
  gte,
  inArray,
  like,
  lt,
  min,
  ne,
  or,
} from "drizzle-orm";
import type { z } from "zod";

import type {
  ShowType,
  TagInfo,
  TaskBase,
  TaskKind,
  TaskStatus,
  UpdateTaskSchema,
  ReorderArchivePageSchema,
} from "#lib/schemas.ts";
import { getHeadSortOrder } from "#lib/task-order.ts";
import { compareTagName } from "#lib/tag-sort.ts";
import { getDb } from "../db";
import { lists, tasks } from "../schema";
import { listAttachmentsForTasks } from "./attachments";
import {
  toUtcIso,
  fromUtcIso,
  parseTags,
  serializeTags,
  splitTitle,
  splitNotes,
  touchListUpdated,
  getOwnedList,
  lockOwnedLists,
  resolveEdit,
  type DbConnection,
} from "./common";

export type { TagInfo } from "#lib/schemas.ts";

type UpdateTaskData = Omit<
  z.infer<typeof UpdateTaskSchema>,
  "listId" | "taskId"
>;

function toTaskInfo(
  task: typeof tasks.$inferSelect,
  attachments: Awaited<ReturnType<typeof listAttachmentsForTasks>>,
) {
  return {
    id: task.id,
    title: splitTitle(task.text),
    notes: splitNotes(task.text),
    status: task.status,
    kind: task.kind,
    tags: parseTags(task.tags),
    attachments: attachments.get(task.id) ?? [],
  };
}

export type TaskInfo = ReturnType<typeof toTaskInfo>;
export type SearchTaskResult = Awaited<ReturnType<typeof searchTasks>>[number];
export type GetTasksResult = Awaited<ReturnType<typeof listTasks>>;
// pyfltr: allow-comment — updatedは確定前に記録するため、読み取りの後に確定した更新も次の差分に含める。
// pyfltr: allow-comment — 余裕は書き込みのトランザクションの所要を覆う。重ねて返す分はクライアントがIDで併合する。
const DELTA_CURSOR_MARGIN_MS = 60_000;

export type GetActiveTasksResult = Awaited<ReturnType<typeof listActiveTasks>>;
export type TaskListItem = GetActiveTasksResult["tasks"][number];

export async function listActiveTasks(
  userId: number,
  since?: Date,
  archiveListId?: number,
) {
  const db = getDb();
  const readStartedAt = Date.now();

  const userLists = await db
    .select({ id: lists.id })
    .from(lists)
    .where(
      and(
        eq(lists.user_id, userId),
        since && archiveListId !== undefined
          ? undefined
          : or(
              eq(lists.status, "active"),
              archiveListId === undefined
                ? undefined
                : eq(lists.id, archiveListId),
            ),
      ),
    );
  const listIds = userLists.map((l) => l.id);

  let rows: (typeof tasks.$inferSelect)[];
  let mode: "full" | "delta";

  if (listIds.length === 0) {
    rows = [];
    mode = since ? "delta" : "full";
  } else if (since) {
    rows = await db
      .select()
      .from(tasks)
      .where(and(inArray(tasks.list_id, listIds), gte(tasks.updated, since)));
    mode = "delta";
  } else {
    rows = await db
      .select()
      .from(tasks)
      .where(
        and(
          inArray(tasks.list_id, listIds),
          or(
            ne(tasks.status, "archived"),
            archiveListId === undefined
              ? undefined
              : eq(tasks.list_id, archiveListId),
          ),
        ),
      );
    mode = "full";
  }

  const attachmentsByTask = await listAttachmentsForTasks(
    rows.map((t) => t.id),
  );
  const taskList = rows.map((t) => ({
    ...toTaskInfo(t, attachmentsByTask),
    listId: t.list_id,
    sortOrder: t.sort_order,
    updated: toUtcIso(t.updated),
  }));

  const serverTime = new Date(
    Math.floor((readStartedAt - DELTA_CURSOR_MARGIN_MS) / 1000) * 1000,
  ).toISOString();

  return { tasks: taskList, serverTime, mode };
}

export async function listTasks(
  userId: number,
  listId: number,
  showType: ShowType,
  ifModifiedSince?: string,
) {
  const list = await getOwnedList(listId, userId);

  if (ifModifiedSince) {
    try {
      const clientMs = new Date(ifModifiedSince).getTime();
      const serverMs = list.last_updated.getTime();
      if (serverMs <= clientMs) return { status: 304 as const };
    } catch {}
  }

  const db = getDb();
  const rows = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.list_id, listId), taskStatusFilter(showType)))
    .orderBy(asc(tasks.sort_order), asc(tasks.id));
  const data = await convertTasks(rows);

  const lastModified = toUtcIso(list.last_updated);
  return { status: 200 as const, data, lastModified };
}

export async function getTask(userId: number, taskId: number) {
  const [row] = await getDb()
    .select({ task: tasks, listTitle: lists.title })
    .from(tasks)
    .innerJoin(lists, eq(lists.id, tasks.list_id))
    .where(and(eq(tasks.id, taskId), eq(lists.user_id, userId)))
    .limit(1);
  if (!row) throw new ApiError("task_not_found");
  const [task] = await convertTasks([row.task]);
  return { ...task, listTitle: row.listTitle };
}

export async function createTask(
  userId: number,
  listId: number,
  text: string,
  tagList: TagInfo[] = [],
  kind: TaskKind = "normal",
  connection?: DbConnection,
): Promise<number> {
  const insertTask = async (db: DbConnection) => {
    // pyfltr: allow-comment — リストの削除と競合しても、外部キー付きの挿入を始める前に対象不在を返す。
    await lockOwnedLists(db, userId, [listId]);
    const cleanText = text.trimEnd();
    const now = new Date();
    const [{ minOrder }] = await db
      .select({ minOrder: min(tasks.sort_order) })
      .from(tasks)
      .where(eq(tasks.list_id, listId));
    const sortOrder = getHeadSortOrder(minOrder === null ? [] : [minOrder]);
    const result = await db
      .insert(tasks)
      .values({
        list_id: listId,
        status: "active",
        kind,
        text: cleanText,
        tags: serializeTags(tagList),
        sort_order: sortOrder,
        created: now,
        updated: now,
      })
      .$returningId();
    await touchListUpdated(listId, db);
    return result[0].id;
  };
  return connection ? insertTask(connection) : getDb().transaction(insertTask);
}

export async function restoreTask(
  userId: number,
  listId: number,
  taskId: number,
): Promise<void> {
  await getDb().transaction(async (db) => {
    await getOwnedList(listId, userId, db);
    const [result] = await db
      .update(tasks)
      .set({ status: "completed", updated: new Date() })
      .where(
        and(
          eq(tasks.id, taskId),
          eq(tasks.list_id, listId),
          eq(tasks.status, "archived"),
        ),
      );
    if (result.affectedRows !== 1) throw new ApiError("task_not_found");
    await touchListUpdated(listId, db);
  });
}

export async function updateTask(
  userId: number,
  listId: number,
  taskId: number,
  data: UpdateTaskData,
  connection?: DbConnection,
): Promise<void> {
  if (!connection) {
    await getDb().transaction((tx) =>
      updateTask(userId, listId, taskId, data, tx),
    );
    return;
  }
  const db = connection;
  await getOwnedList(listId, userId, db);
  const taskRows = await db
    .select()
    .from(tasks, { forceIndex: "PRIMARY" })
    .where(and(eq(tasks.id, taskId), eq(tasks.list_id, listId)))
    .for("update")
    .limit(1);
  if (taskRows.length === 0) throw new ApiError("task_not_found");
  const task = taskRows[0];

  const updates: Partial<typeof tasks.$inferInsert> = {};

  if (data.text !== undefined) {
    updates.text = data.text.trimEnd();
    if (!data.keepOrder) {
      const [{ minOrder }] = await db
        .select({ minOrder: min(tasks.sort_order) })
        .from(tasks)
        .where(eq(tasks.list_id, listId));
      const currentMin = minOrder ?? task.sort_order;
      if (task.sort_order > currentMin) {
        updates.sort_order = getHeadSortOrder([currentMin]);
      }
    }
    updates.updated = new Date();
  }
  if (data.status !== undefined) {
    if (task.status !== "completed" && data.status === "completed") {
      updates.completed = new Date();
    }
    updates.status = data.status;
    updates.updated = new Date();
  }
  if ("completed" in data) {
    updates.completed =
      data.completed === null || data.completed === undefined
        ? null
        : fromUtcIso(data.completed);
    updates.updated = new Date();
  }
  if (data.tags !== undefined) {
    updates.tags = serializeTags(data.tags);
    updates.updated = new Date();
  }
  if (data.kind !== undefined) {
    updates.kind = data.kind;
    updates.updated = new Date();
  }

  if (data.moveTo !== undefined) {
    const moveTo = data.moveTo;
    if (moveTo !== listId) {
      await lockOwnedLists(db, userId, [listId, moveTo]);
      updates.list_id = moveTo;
      const [{ minOrder }] = await db
        .select({ minOrder: min(tasks.sort_order) })
        .from(tasks)
        .where(eq(tasks.list_id, moveTo));
      updates.sort_order = getHeadSortOrder(
        minOrder === null ? [] : [minOrder],
      );
      updates.updated = new Date();
      await touchListUpdated(moveTo, db);
    }
  }

  if (Object.keys(updates).length > 0) {
    await db.update(tasks).set(updates).where(eq(tasks.id, taskId));
  }
  await touchListUpdated(listId, db);
}

// pyfltr: allow-comment — 編集前の値を付けて後から届いた更新を、今の内容と項目ごとに比べて反映する。
export async function updateTaskFromBase(
  userId: number,
  baseListId: number,
  taskId: number,
  data: UpdateTaskData,
  base: TaskBase,
  overwrite: boolean,
  connection?: DbConnection,
): Promise<void> {
  if (!connection) {
    await getDb().transaction((tx) =>
      updateTaskFromBase(userId, baseListId, taskId, data, base, overwrite, tx),
    );
    return;
  }
  const db = connection;
  const [task] = await db
    .select()
    .from(tasks, { forceIndex: "PRIMARY" })
    .where(eq(tasks.id, taskId))
    .for("update");
  if (!task) throw new ApiError("task_not_found");
  await getOwnedList(task.list_id, userId, db);

  const { text, status, completed, tags, kind, moveTo, keepOrder } = data;
  const writes = <T>(values: { base: T; current: T; next: T }) =>
    resolveEdit(values, overwrite);
  const merged: UpdateTaskData = { keepOrder };
  if (
    text !== undefined &&
    writes({
      base: textKey(base.text),
      current: textKey(task.text),
      next: textKey(text),
    })
  )
    merged.text = text;
  if (
    status !== undefined &&
    writes({ base: base.status, current: task.status, next: status })
  ) {
    merged.status = status;
  }
  if (
    completed !== undefined &&
    (merged.status !== undefined ||
      (status === undefined && task.status === base.status))
  )
    merged.completed = completed;
  if (
    tags !== undefined &&
    writes({
      base: tagsKey(base.tags),
      current: tagsKey(parseTags(task.tags)),
      next: tagsKey(tags),
    })
  )
    merged.tags = tags;
  if (
    kind !== undefined &&
    writes({ base: base.kind, current: task.kind, next: kind })
  )
    merged.kind = kind;
  if (
    moveTo !== undefined &&
    writes({ base: baseListId, current: task.list_id, next: moveTo })
  )
    merged.moveTo = moveTo;
  await updateTask(userId, task.list_id, taskId, merged, db);
}

function textKey(text: string): string {
  return JSON.stringify([splitTitle(text), splitNotes(text)]);
}

function tagsKey(tagList: TagInfo[]): string {
  return JSON.stringify(
    [...tagList].sort(compareTagName).map(({ name, color }) => [name, color]),
  );
}

const TASK_PAGE_SIZE = 50;

function taskStatusFilter(showType: ShowType) {
  if (showType === "all") return undefined;
  return showType === "archived"
    ? eq(tasks.status, "archived")
    : ne(tasks.status, "archived");
}

function matchingTaskFilter(query: string, showType: ShowType) {
  const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
  return and(taskStatusFilter(showType), like(tasks.text, pattern));
}

function searchFilter(userId: number, query: string, showType: ShowType) {
  return and(
    eq(lists.user_id, userId),
    showType === "active" ? eq(lists.status, "active") : undefined,
    matchingTaskFilter(query, showType),
  );
}

async function convertTasks<T extends typeof tasks.$inferSelect>(
  rows: T[],
  db?: DbConnection,
) {
  const attachments = await listAttachmentsForTasks(
    rows.map((row) => row.id),
    db,
  );
  return rows.map((row) => toTaskInfo(row, attachments));
}

function pageResult<T>(rows: T[], page: number, total: number) {
  return {
    tasks: rows,
    page,
    pageSize: TASK_PAGE_SIZE,
    total,
    hasPrevious: page > 0,
    hasNext: (page + 1) * TASK_PAGE_SIZE < total,
  };
}

export async function listTaskPage(
  userId: number,
  listId: number,
  page: number,
) {
  return getDb().transaction(
    async (db) => {
      await getOwnedList(listId, userId, db);
      const filter = and(
        eq(tasks.list_id, listId),
        taskStatusFilter("archived"),
      );
      const [{ total }] = await db
        .select({ total: count() })
        .from(tasks)
        .where(filter);
      const rows = await db
        .select()
        .from(tasks)
        .where(filter)
        .orderBy(asc(tasks.sort_order), asc(tasks.id))
        .limit(TASK_PAGE_SIZE)
        .offset(page * TASK_PAGE_SIZE);
      return pageResult(await convertTasks(rows, db), page, total);
    },
    { isolationLevel: "repeatable read" },
  );
}

export async function findArchivePage(
  userId: number,
  listId: number,
  taskId: number,
) {
  return getDb().transaction(
    async (db) => {
      await getOwnedList(listId, userId, db);
      const filter = and(
        eq(tasks.list_id, listId),
        taskStatusFilter("archived"),
      );
      const [target] = await db
        .select({ sortOrder: tasks.sort_order })
        .from(tasks)
        .where(and(filter, eq(tasks.id, taskId)));
      if (!target) return { page: 0 };
      const [{ before }] = await db
        .select({ before: count() })
        .from(tasks)
        .where(
          and(
            filter,
            or(
              lt(tasks.sort_order, target.sortOrder),
              and(eq(tasks.sort_order, target.sortOrder), lt(tasks.id, taskId)),
            ),
          ),
        );
      return { page: Math.floor(before / TASK_PAGE_SIZE) };
    },
    { isolationLevel: "repeatable read" },
  );
}

export async function archiveTagCandidates(userId: number, listId: number) {
  const db = getDb();
  await getOwnedList(listId, userId, db);
  const rows = await db
    .select({ tags: tasks.tags })
    .from(tasks)
    .where(
      and(
        eq(tasks.list_id, listId),
        taskStatusFilter("archived"),
        ne(tasks.tags, "[]"),
      ),
    )
    .orderBy(asc(tasks.sort_order), asc(tasks.id));
  const tags = new Map<string, TagInfo>();
  for (const row of rows) {
    for (const tag of parseTags(row.tags)) {
      if (!tags.has(tag.name)) tags.set(tag.name, tag);
    }
  }
  return [...tags.values()];
}

async function convertSearchRows(
  rows: { task: typeof tasks.$inferSelect; listTitle: string }[],
  db?: DbConnection,
) {
  const data = await convertTasks(
    rows.map(({ task }) => task),
    db,
  );
  return data.map((task, i) => ({
    ...task,
    listId: rows[i].task.list_id,
    listTitle: rows[i].listTitle,
  }));
}

export async function searchTasks(
  userId: number,
  query: string,
  showType: ShowType,
) {
  const rows = await getDb()
    .select({ task: tasks, listTitle: lists.title })
    .from(tasks)
    .innerJoin(lists, eq(tasks.list_id, lists.id))
    .where(searchFilter(userId, query, showType))
    .orderBy(asc(tasks.sort_order), asc(tasks.id));
  return convertSearchRows(rows);
}

export async function searchTaskPage(
  userId: number,
  query: string,
  showType: ShowType,
  selectedListId: number | null,
  page: number,
) {
  return getDb().transaction(
    async (db) => {
      const filter = searchFilter(userId, query, showType);
      const [{ total }] = await db
        .select({ total: count() })
        .from(tasks)
        .innerJoin(lists, eq(tasks.list_id, lists.id))
        .where(filter);
      const groups = db
        .select({
          listId: tasks.list_id,
          firstOrder: min(tasks.sort_order).as("first_order"),
        })
        .from(tasks)
        .innerJoin(lists, eq(tasks.list_id, lists.id))
        .where(filter)
        .groupBy(tasks.list_id)
        .as("matched_lists");
      const matches = await db
        .select({ id: tasks.id })
        .from(tasks)
        .innerJoin(groups, eq(tasks.list_id, groups.listId))
        .where(matchingTaskFilter(query, showType))
        .orderBy(
          sql`case when ${tasks.list_id} = ${selectedListId} then 0 else 1 end`,
          asc(groups.firstOrder),
          asc(tasks.list_id),
          asc(tasks.sort_order),
          asc(tasks.id),
        )
        .limit(TASK_PAGE_SIZE)
        .offset(page * TASK_PAGE_SIZE);
      if (matches.length === 0) return pageResult([], page, total);

      const rows = await db
        .select({ task: tasks, listTitle: lists.title })
        .from(tasks)
        .innerJoin(lists, eq(tasks.list_id, lists.id))
        .where(
          inArray(
            tasks.id,
            matches.map(({ id }) => id),
          ),
        );
      const byId = new Map(rows.map((row) => [row.task.id, row]));
      return pageResult(
        await convertSearchRows(
          matches.map(({ id }) => byId.get(id)!),
          db,
        ),
        page,
        total,
      );
    },
    { isolationLevel: "repeatable read" },
  );
}

export function planArchivePageReorder(
  rows: ReadonlyArray<{ id: number; order: number; status: TaskStatus }>,
  page: number,
  change: z.infer<typeof ReorderArchivePageSchema>["change"],
  pageSize = TASK_PAGE_SIZE,
): Array<{ id: number; order: number }> {
  const archive = rows.filter((row) => row.status === "archived");
  const offset = page * pageSize;
  const current = archive.slice(offset, offset + pageSize);
  const ordered = [...rows];
  if (change.kind === "reorder") {
    const byId = new Map(current.map((row) => [row.id, row]));
    if (
      byId.size !== change.taskIds.length ||
      new Set(change.taskIds).size !== byId.size ||
      change.taskIds.some((id) => !byId.has(id))
    )
      throw new ApiError("task_not_found");
    const positions = current.map((row) => rows.indexOf(row));
    positions.forEach((position, i) => {
      ordered[position] = byId.get(change.taskIds[i])!;
    });
  } else {
    const moved = current.find((row) => row.id === change.taskId);
    const neighbor =
      archive[change.kind === "previous" ? offset - 1 : offset + pageSize];
    if (!moved || !neighbor) throw new ApiError("task_not_found");
    ordered.splice(ordered.indexOf(moved), 1);
    ordered.splice(
      ordered.indexOf(neighbor) + (change.kind === "next" ? 1 : 0),
      0,
      moved,
    );

    const destination = ordered.indexOf(moved);
    const lower = ordered[destination - 1]?.order ?? -2147483649;
    const upper = ordered[destination + 1]?.order ?? 2147483648;
    if (upper - lower > 1) {
      return [{ id: moved.id, order: Math.floor((lower + upper) / 2) }];
    }
  }

  const needsRenumber =
    change.kind !== "reorder" ||
    ordered.some(
      (row, i) =>
        i > 0 &&
        rows[i - 1].order === rows[i].order &&
        ordered[i - 1].id > row.id,
    );
  return ordered.flatMap((row, i) => {
    const order = needsRenumber ? i : rows[i].order;
    return row.order === order ? [] : [{ id: row.id, order }];
  });
}

export function lockListTasks(
  db: DbConnection,
  listId: number,
  status?: TaskStatus,
) {
  // pyfltr: allow-comment — ORDER BYだけではロック取得後にソートされうる。list_id_idxは同じlist_id内を主キー順に走査する。
  return db
    .select({ id: tasks.id, order: tasks.sort_order, status: tasks.status })
    .from(tasks, { forceIndex: "list_id_idx" })
    .where(and(eq(tasks.list_id, listId), status && eq(tasks.status, status)))
    .orderBy(asc(tasks.id))
    .for("update");
}

export async function reorderArchivePage(
  userId: number,
  { listId, page, change }: z.infer<typeof ReorderArchivePageSchema>,
) {
  await getDb().transaction(async (db) => {
    await getOwnedList(listId, userId, db);
    const rows = await lockListTasks(db, listId);
    rows.sort((a, b) => a.order - b.order || a.id - b.id);
    const now = new Date();
    for (const { id, order } of planArchivePageReorder(rows, page, change)) {
      await db
        .update(tasks)
        .set({ sort_order: order, updated: now })
        .where(eq(tasks.id, id));
    }
    await touchListUpdated(listId, db);
  });
}

export async function reorderTasks(
  userId: number,
  listId: number,
  taskIds: number[],
): Promise<void> {
  await getDb().transaction(async (db) => {
    await getOwnedList(listId, userId, db);
    const now = new Date();
    const updates = taskIds.map((id, i) => ({ id, order: i * 1000 }));
    for (const { id, order } of updates.sort((a, b) => a.id - b.id)) {
      await db
        .update(tasks)
        .set({ sort_order: order, updated: now })
        .where(and(eq(tasks.id, id), eq(tasks.list_id, listId)));
    }
    await touchListUpdated(listId, db);
  });
}
