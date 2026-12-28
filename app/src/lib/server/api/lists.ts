import { ApiError } from "../api-errors";

import { and, asc, count, eq, inArray, min } from "drizzle-orm";

import type { ShowType } from "#lib/schemas.ts";
import { matchesShowType } from "#lib/show-type.ts";
import { getHeadSortOrder } from "#lib/task-order.ts";
import { adjustUpdatedTimestamps, mergeByTimestamp } from "../merge-utils";
import { getDb } from "../db";
import { attachments, lists, schedules, tasks } from "../schema";
import {
  toUtcIso,
  touchListUpdated,
  getOwnedList,
  lockOwnedLists,
} from "./common";
import { lockListTasks } from "./tasks";

export type ListInfo = Awaited<ReturnType<typeof listLists>>[number];

/**
 * ユーザーの全リストについて、未完了（status="active"または"running"）かつ kind="todo" の
 * タスク件数を list_id ごとに集計する。
 *
 * `listLists` のクエリ（lists 単独取得 + JS側フィルタ）とは別クエリとして扱う。
 * 1クエリのJOIN + GROUP BYへ統合せず2クエリ構成とすることで、
 * MySQLのGROUP BY厳格モードの影響を避ける。
 */
async function countTodoTasksByList(
  userId: number,
): Promise<Map<number, number>> {
  const db = getDb();
  const rows = await db
    .select({ listId: tasks.list_id, todoCount: count() })
    .from(tasks)
    .innerJoin(lists, eq(tasks.list_id, lists.id))
    .where(
      and(
        eq(lists.user_id, userId),
        inArray(tasks.status, ["active", "running"]),
        eq(tasks.kind, "todo"),
      ),
    )
    .groupBy(tasks.list_id);
  return new Map(rows.map((r) => [r.listId, r.todoCount]));
}

export async function listLists(userId: number, showType: ShowType) {
  const db = getDb();
  const rows = await db
    .select()
    .from(lists)
    .where(eq(lists.user_id, userId))
    .orderBy(asc(lists.title));
  const todoCounts = await countTodoTasksByList(userId);
  return rows
    .filter((r) => matchesShowType(r.status, showType, "list"))
    .map((r) => ({
      id: r.id,
      title: r.title,
      sortOrder: r.sort_order,
      lastUpdated: toUtcIso(r.last_updated),
      status: r.status,
      todoCount: todoCounts.get(r.id) ?? 0,
    }));
}

export async function createList(
  userId: number,
  title: string,
): Promise<number> {
  const db = getDb();
  const [{ minOrder }] = await db
    .select({ minOrder: min(lists.sort_order) })
    .from(lists)
    .where(eq(lists.user_id, userId));
  const sortOrder = getHeadSortOrder(minOrder === null ? [] : [minOrder]);
  const result = await db
    .insert(lists)
    .values({
      title,
      user_id: userId,
      status: "active",
      sort_order: sortOrder,
      last_updated: new Date(),
    })
    .$returningId();
  return result[0].id;
}

export async function clearList(userId: number, listId: number): Promise<void> {
  await getDb().transaction(async (db) => {
    await getOwnedList(listId, userId, db);
    const completed = await lockListTasks(db, listId, "completed");
    if (completed.length > 0) {
      await db
        .update(tasks)
        .set({ status: "archived", updated: new Date() })
        .where(
          inArray(
            tasks.id,
            completed.map(({ id }) => id),
          ),
        );
    }
    await touchListUpdated(listId, db);
  });
}

export async function renameList(
  userId: number,
  listId: number,
  title: string,
): Promise<void> {
  await getDb().transaction(async (db) => {
    await lockOwnedLists(db, userId, [listId]);
    await db.update(lists).set({ title }).where(eq(lists.id, listId));
    await touchListUpdated(listId, db);
  });
}

export async function deleteList(
  userId: number,
  listId: number,
): Promise<void> {
  // 削除の冪等性は .claude/skills/add-trpc-procedure/SKILL.md「DB層の実装」に従う。
  // 外部キーの RESTRICT に合わせ、子テーブルを先に削除する。
  const db = getDb();
  await db.transaction(async (tx) => {
    const owned = await tx
      .select({ id: lists.id })
      .from(lists)
      .where(and(eq(lists.id, listId), eq(lists.user_id, userId)))
      .limit(1);
    if (owned.length === 0) return;

    // タスクの行を FOR UPDATE でロックし、createAttachment 側の同一行ロックと
    // 順序を揃えて競合を防ぐ。
    await lockListTasks(tx, listId);
    await tx
      .select({ id: lists.id })
      .from(lists, { forceIndex: "PRIMARY" })
      .where(eq(lists.id, listId))
      .for("update");
    // pyfltr: allow-comment — リストを確保すると追加と移動が止まるため、確保までに増えたタスクもここで読み直して消す。
    const taskRows = await lockListTasks(tx, listId);
    const taskIds = taskRows.map((t) => t.id);

    if (taskIds.length > 0) {
      await tx.delete(attachments).where(inArray(attachments.task_id, taskIds));
      await tx.delete(tasks).where(inArray(tasks.id, taskIds));
    }
    await tx.delete(schedules).where(eq(schedules.list_id, listId));
    await tx.delete(lists).where(eq(lists.id, listId));
  });
}

export async function archiveList(
  userId: number,
  listId: number,
): Promise<void> {
  await getOwnedList(listId, userId);
  const db = getDb();
  await db
    .update(lists)
    .set({ status: "archived" })
    .where(eq(lists.id, listId));
}

export async function mergeLists(
  userId: number,
  sourceListId: number,
  targetListId: number,
): Promise<void> {
  if (sourceListId === targetListId) {
    throw new ApiError("same_list");
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await tryMergeLists(userId, sourceListId, targetListId)) return;
  }
  throw new ApiError("list_merge_conflict");
}

function tryMergeLists(
  userId: number,
  sourceListId: number,
  targetListId: number,
): Promise<boolean> {
  return getDb().transaction(async (db) => {
    await getOwnedList(sourceListId, userId, db);
    await getOwnedList(targetListId, userId, db);

    const membership = inArray(tasks.list_id, [sourceListId, targetListId]);
    const candidates = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(membership)
      .orderBy(asc(tasks.id));
    const sourceTasks: (typeof tasks.$inferSelect)[] = [];
    const targetTasks: (typeof tasks.$inferSelect)[] = [];
    // pyfltr: allow-comment — 通常のタスク編集や添付と同じく、リストよりタスクを先にロックする。
    for (const { id } of candidates) {
      const [task] = await db
        .select()
        .from(tasks, { forceIndex: "PRIMARY" })
        .where(eq(tasks.id, id))
        .for("update");
      if (task?.list_id === sourceListId) sourceTasks.push(task);
      if (task?.list_id === targetListId) targetTasks.push(task);
    }
    const lockedLists = await lockOwnedLists(db, userId, [
      sourceListId,
      targetListId,
    ]);
    const sourceList = lockedLists.get(sourceListId)!;
    const targetList = lockedLists.get(targetListId)!;
    if (sourceList.status !== "active" || targetList.status !== "active") {
      throw new ApiError("list_not_active");
    }
    // pyfltr: allow-comment — リストを確保した後で初めて見えたタスクは逆順にロックせず、書き込む前にやり直す。
    const [{ total }] = await db
      .select({ total: count() })
      .from(tasks)
      .where(membership);
    if (total !== sourceTasks.length + targetTasks.length) return false;

    sourceTasks.sort((a, b) => a.sort_order - b.sort_order);
    targetTasks.sort((a, b) => a.sort_order - b.sort_order);

    const sourceAdjusted = adjustUpdatedTimestamps(sourceTasks);
    const targetAdjusted = adjustUpdatedTimestamps(targetTasks);

    const merged = mergeByTimestamp(
      targetTasks.map((t, i) => ({ task: t, adjusted: targetAdjusted[i]! })),
      sourceTasks.map((t, i) => ({ task: t, adjusted: sourceAdjusted[i]! })),
    );

    const mergedAt = new Date();
    for (const [i, { task }] of merged.entries()) {
      const sortOrder = i * 1000;
      if (task.list_id === targetListId && task.sort_order === sortOrder) {
        continue;
      }
      await db
        .update(tasks)
        .set({
          list_id: targetListId,
          sort_order: sortOrder,
          updated: mergedAt,
        })
        .where(eq(tasks.id, task.id));
    }

    await db
      .update(schedules)
      .set({ list_id: targetListId })
      .where(eq(schedules.list_id, sourceListId));

    await db.delete(lists).where(eq(lists.id, sourceListId));
    await touchListUpdated(targetListId, db);
    return true;
  });
}

export async function unarchiveList(
  userId: number,
  listId: number,
): Promise<void> {
  await getOwnedList(listId, userId);
  const db = getDb();
  await db.update(lists).set({ status: "active" }).where(eq(lists.id, listId));
}
