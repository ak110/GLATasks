import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { describe, expect } from "vitest";

import { getDb } from "./db";
import {
  attachments,
  calorieAutoRecords,
  calorieItems,
  calorieRecords,
  lists,
  schedules,
  tasks,
  timers,
  users,
} from "./schema";

export const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

// pyfltr: allow-comment — SHOW FULL PROCESSLISTは、並行する試験が追加する10 MiBの添付のINSERTも全文を返し、1回で1秒を超えることがあるため、本文が切り詰められるinformation_schemaから読む。
export async function waitForRunningQuery(
  where: (query: string) => boolean,
  count = 1,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const [rows] = await getDb().execute(
          sql`SELECT INFO AS query FROM information_schema.PROCESSLIST WHERE INFO IS NOT NULL`,
        );
        if (!Array.isArray(rows)) {
          throw new Error("process list must be an array");
        }
        return rows.filter(
          (row) =>
            "query" in row && typeof row.query === "string" && where(row.query),
        ).length;
      },
      { timeout: 10_000 },
    )
    .toBe(count);
}

export async function createFixtureUser(): Promise<number> {
  const [{ id }] = await getDb()
    .insert(users)
    .values({
      user: `test${randomUUID().replaceAll("-", "").slice(0, 24)}`,
      pass_hash: "dummy",
      joined: new Date(),
    })
    .$returningId();
  return id;
}

export async function createFixtureList(userId?: number) {
  const ownerId = userId ?? (await createFixtureUser());
  const [{ id: listId }] = await getDb()
    .insert(lists)
    .values({
      user_id: ownerId,
      title: "DB試験用リスト",
      last_updated: new Date(),
    })
    .$returningId();
  return { userId: ownerId, listId };
}

export async function createFixtureTask(userId?: number) {
  const fixture = await createFixtureList(userId);
  const now = new Date();
  const [{ id: taskId }] = await getDb()
    .insert(tasks)
    .values({
      list_id: fixture.listId,
      text: "DB試験用タスク",
      created: now,
      updated: now,
    })
    .$returningId();
  return { ...fixture, taskId };
}

export type CleanupFixturesOptions = {
  isolationLevel?: "read committed" | "repeatable read";
  afterTaskIdsRead?: () => Promise<void>;
};

/**
 * 所有する利用者と、その子のフィクスチャを回収する。
 *
 * 回収のトランザクションはREAD COMMITTEDで実行する。
 * MariaDBの`innodb_snapshot_isolation=ON`とREPEATABLE READでは、最初の読み取りで作った読み取りビューの後に
 * 別の接続が削除対象の行を更新すると、その行の削除が`ER_CHECKREAD`（1020）で失敗する。
 * 定期処理（`processSchedules`）は全リストの有効な予定を走査して更新するため、別の試験の実行がフィクスチャの予定を更新しうる。
 * 回収は固定のuserIdの行を消すだけで読み取りビューの一貫性を必要としないため、文ごとに最新の行を読む分離レベルを使う。
 */
export async function cleanupFixtures(
  userIds: number[],
  options: CleanupFixturesOptions = {},
): Promise<void> {
  if (userIds.length === 0) return;
  await getDb().transaction(
    async (tx) => {
      const listRows = await tx
        .select({ id: lists.id })
        .from(lists)
        .where(inArray(lists.user_id, userIds));
      const listIds = listRows.map((row) => row.id);
      if (listIds.length > 0) {
        // pyfltr: allow-comment — タスクの列挙後にprocessSchedulesがタスクを追加すると、外部キー制約でリストを削除できない。
        // pyfltr: allow-comment — 一括のロックや削除では全表走査で別の試験のリストも確保し、添付の追加や他の回収とデッドロックする。
        for (const listId of listIds) {
          await tx
            .select({ id: lists.id })
            .from(lists, { forceIndex: "PRIMARY" })
            .where(eq(lists.id, listId))
            .for("update");
        }
        const taskRows = await tx
          .select({ id: tasks.id })
          .from(tasks)
          .where(inArray(tasks.list_id, listIds));
        await options.afterTaskIdsRead?.();
        const taskIds = taskRows.map((row) => row.id);
        if (taskIds.length > 0) {
          await tx
            .delete(attachments)
            .where(inArray(attachments.task_id, taskIds));
          await tx.delete(tasks).where(inArray(tasks.id, taskIds));
        }
        await tx.delete(schedules).where(inArray(schedules.list_id, listIds));
        for (const listId of listIds) {
          await tx.delete(lists).where(eq(lists.id, listId));
        }
      }
      await tx.delete(timers).where(inArray(timers.user_id, userIds));
      await tx
        .delete(calorieAutoRecords)
        .where(inArray(calorieAutoRecords.user_id, userIds));
      await tx
        .delete(calorieRecords)
        .where(inArray(calorieRecords.user_id, userIds));
      await tx
        .delete(calorieItems)
        .where(inArray(calorieItems.user_id, userIds));
      await tx.delete(users).where(inArray(users.id, userIds));
    },
    { isolationLevel: options.isolationLevel ?? "read committed" },
  );
}
