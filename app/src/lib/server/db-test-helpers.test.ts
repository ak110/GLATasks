import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";

import {
  cleanupFixtures,
  createFixtureList,
  describeDb,
} from "./db-test-helpers";
import { getDb } from "./db";
import { lists, schedules, tasks, users } from "./schema";

async function createFixtureWithSchedule() {
  const { userId, listId } = await createFixtureList();
  const now = new Date();
  const [{ id: scheduleId }] = await getDb()
    .insert(schedules)
    .values({
      list_id: listId,
      title: "回収試験の予定",
      tags: "[]",
      rrule: "DTSTART;TZID=Asia/Tokyo:20260101T090000\nRRULE:FREQ=DAILY",
      last_fired: null,
      enabled: 1,
      sort_order: 0,
      created: now,
      updated: now,
    })
    .$returningId();
  return { userId, listId, scheduleId };
}

async function updateScheduleConcurrently(scheduleId: number): Promise<void> {
  const fired = new Date("2026-01-05T00:00:00.000Z");
  await getDb()
    .update(schedules)
    .set({ last_fired: fired, updated: fired })
    .where(eq(schedules.id, scheduleId));
}

async function snapshotIsolationEnabled(): Promise<boolean> {
  const [rows] = (await getDb().execute(
    sql`SELECT @@innodb_snapshot_isolation AS enabled`,
  )) as unknown as [Array<{ enabled: number | string }>];
  return Number(rows[0]?.enabled) === 1;
}

describeDb("fixture回収と同時更新", () => {
  const leftovers: number[] = [];

  afterAll(async () => {
    await cleanupFixtures(leftovers);
  });

  it("回収中のリストを定期処理が確保してタスクを追加できない", async () => {
    const { userId, listId } = await createFixtureList();
    const other = await createFixtureList();
    leftovers.push(userId, other.userId);
    let acquired: number[] = [];
    await cleanupFixtures([userId], {
      afterTaskIdsRead: async () => {
        await getDb().transaction(async (tx) => {
          const rows = await tx
            .select({ id: lists.id })
            .from(lists, { forceIndex: "PRIMARY" })
            .where(inArray(lists.id, [listId, other.listId]))
            .for("update", { skipLocked: true });
          acquired = rows.map((row) => row.id);
          if (acquired.includes(listId)) {
            const now = new Date();
            await tx.insert(tasks).values({
              list_id: listId,
              text: "回収中のタスク",
              created: now,
              updated: now,
            });
          }
        });
      },
    });
    expect(acquired).toEqual([other.listId]);
    expect(
      await getDb().select().from(lists).where(eq(lists.id, listId)),
    ).toEqual([]);
  });

  it("REPEATABLE READでは回収中の予定の更新で削除が失敗し、既定の回収は成功する", async () => {
    const before = await createFixtureWithSchedule();
    leftovers.push(before.userId);
    // pyfltr: allow-comment — 回収の開始後に別の問い合わせを待つと、先に起きた回収の失敗が受け取り手のない失敗になるため、設定は開始前に読む。
    const snapshotIsolation = await snapshotIsolationEnabled();
    const repeatable = cleanupFixtures([before.userId], {
      isolationLevel: "repeatable read",
      afterTaskIdsRead: () => updateScheduleConcurrently(before.scheduleId),
    });
    if (snapshotIsolation) {
      await expect(repeatable).rejects.toMatchObject({
        cause: expect.objectContaining({ code: "ER_CHECKREAD" }),
      });
    } else {
      await repeatable;
    }

    const after = await createFixtureWithSchedule();
    await cleanupFixtures([after.userId], {
      afterTaskIdsRead: () => updateScheduleConcurrently(after.scheduleId),
    });
    const db = getDb();
    expect(
      await db
        .select()
        .from(schedules)
        .where(eq(schedules.id, after.scheduleId)),
    ).toEqual([]);
    expect(
      await db.select().from(lists).where(eq(lists.id, after.listId)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(users)
        .where(inArray(users.id, [after.userId])),
    ).toEqual([]);
  });
});

describeDb("DB接続の分離レベル", () => {
  it("同時に使う全ての接続で、transactionの外の文もREAD COMMITTEDで動く", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        getDb().execute(
          sql`SELECT CONNECTION_ID() AS id, @@tx_isolation AS level, SLEEP(0.2)`,
        ),
      ),
    );
    const rows = results.map(
      ([connectionRows]) =>
        (connectionRows as unknown as Array<{ id: number; level: string }>)[0]!,
    );
    expect(new Set(rows.map(({ id }) => id)).size).toBe(5);
    expect(new Set(rows.map(({ level }) => level))).toEqual(
      new Set(["READ-COMMITTED"]),
    );
  });
});
