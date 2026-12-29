import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";

import { createSchedule, updateSchedule } from "./api/schedules";
import {
  createFixtureList,
  cleanupFixtures,
  describeDb,
  waitForRunningQuery,
} from "./db-test-helpers";
import { getDb } from "./db";
import { lists, schedules, tasks } from "./schema";
import { processSchedules } from "./scheduler";

async function insertSchedule(params: {
  listId: number;
  rrule: string;
  created: Date;
  lastFired?: Date | null;
  tags?: string;
}): Promise<number> {
  const db = getDb();
  const now = new Date();
  const result = await db
    .insert(schedules)
    .values({
      list_id: params.listId,
      title: "定期TODOテスト",
      tags: params.tags ?? "[]",
      rrule: params.rrule,
      last_fired: params.lastFired ?? null,
      enabled: 1,
      sort_order: 0,
      created: params.created,
      updated: now,
    })
    .$returningId();
  return result[0]!.id;
}

async function getLastFired(scheduleId: number): Promise<string | undefined> {
  const rows = await getDb()
    .select({ last_fired: schedules.last_fired })
    .from(schedules)
    .where(eq(schedules.id, scheduleId))
    .limit(1);
  return rows[0]?.last_fired?.toISOString();
}

async function countTodoTasks(listId: number): Promise<number> {
  const db = getDb();
  const rows = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.list_id, listId));
  return rows.length;
}

describeDb("processSchedules", () => {
  const createdUserIds: number[] = [];

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    return () => vi.restoreAllMocks();
  });

  afterAll(async () => {
    await cleanupFixtures(createdUserIds);
  });

  it.each([
    ["再有効化", "2026-01-10T10:00:00+09:00", 0, 4],
    ["回数指定", "2026-01-10T10:00:00+09:00", 0, 3],
    ["回数指定", "2026-01-10T09:00:00+09:00", 1, 3],
  ] as const)(
    "%s（%s）以降の予定だけを生成する",
    async (action, time, first, total) => {
      const { userId, listId } = await createFixtureList();
      createdUserIds.push(userId);
      const rrule = "DTSTART;TZID=Asia/Tokyo:20260101T090000\nRRULE:FREQ=DAILY";
      const id = await insertSchedule({
        listId,
        rrule,
        created: new Date("2026-01-01T00:00:00Z"),
      });
      const now = new Date(time);
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        if (action === "再有効化") {
          vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
          await updateSchedule(userId, id, { enabled: false });
        }
        vi.setSystemTime(now);
        await updateSchedule(
          userId,
          id,
          action === "再有効化"
            ? { enabled: true }
            : { rrule: rrule + ";COUNT=3" },
        );
      } finally {
        vi.useRealTimers();
      }
      await processSchedules(now);
      expect(await countTodoTasks(listId)).toBe(first);
      if (action === "回数指定" && first === 1) {
        vi.useFakeTimers({ toFake: ["Date"] });
        try {
          vi.setSystemTime(new Date(now.getTime() + 60000));
          await updateSchedule(userId, id, { rrule: rrule + ";COUNT=3" });
        } finally {
          vi.useRealTimers();
        }
      }
      await processSchedules(new Date("2026-01-14T00:00:00Z"));
      expect(await countTodoTasks(listId)).toBe(total);
    },
  );

  it("タイトルと同じ意味の繰り返し条件を保存しても残り回数を保つ", async () => {
    const { userId, listId } = await createFixtureList();
    createdUserIds.push(userId);
    const rrule =
      "DTSTART;TZID=Asia/Tokyo:20260101T090000\nRRULE:FREQ=WEEKLY;COUNT=2";
    const id = await insertSchedule({
      listId,
      rrule,
      created: new Date("2026-01-01T00:00:00Z"),
    });
    const updated = await updateSchedule(userId, id, {
      title: "更新",
      rrule: rrule + ";BYDAY=TH;INTERVAL=1",
    });
    expect(updated.lastFired).toBeNull();
    await processSchedules(new Date("2026-01-15T00:00:00Z"));
    expect(await countTodoTasks(listId)).toBe(2);
  });

  it("毎朝9時に1回の新規登録は10時に保存すると翌朝だけ生成し、保存済みの起点は保つ", async () => {
    const { userId, listId } = await createFixtureList();
    createdUserIds.push(userId);
    const rrule =
      "DTSTART;TZID=Asia/Tokyo:20261228T090000\nRRULE:FREQ=DAILY;COUNT=1";
    const created = new Date("2026-12-28T10:00:00+09:00");
    const existingId = await insertSchedule({ listId, rrule, created });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(created);
      await createSchedule(userId, { listId, title: "朝", rrule });
    } finally {
      vi.useRealTimers();
    }
    await processSchedules(new Date("2026-12-29T08:59:59+09:00"));
    expect(await countTodoTasks(listId)).toBe(0);
    await processSchedules(new Date("2026-12-29T09:00:00+09:00"));
    expect(await countTodoTasks(listId)).toBe(1);
    await processSchedules(new Date("2026-12-30T09:00:00+09:00"));
    expect(await countTodoTasks(listId)).toBe(1);
    expect(await getLastFired(existingId)).toBeUndefined();
  });

  it("フィルフォワードで未発火分が、予定のタグを付けたTODOとしてまとめて生成される", async () => {
    const { userId, listId } = await createFixtureList();
    createdUserIds.push(userId);

    const rrule =
      "DTSTART;TZID=Asia/Tokyo:20260101T090000\nRRULE:FREQ=DAILY;INTERVAL=1";
    const tags = '[{"name":"毎日","color":"red"}]';
    await insertSchedule({
      listId,
      rrule,
      tags,
      created: new Date("2026-01-01T00:00:00.000Z"),
    });

    await processSchedules(new Date("2026-01-05T00:00:00.000Z"));

    expect(
      await getDb()
        .select({ text: tasks.text, kind: tasks.kind, tags: tasks.tags })
        .from(tasks)
        .where(eq(tasks.list_id, listId)),
    ).toEqual(Array(5).fill({ text: "定期TODOテスト", kind: "todo", tags }));
  });

  it("フィルフォワード上限30件を超える分はスキップされ、last_fired が実際の最終発火予定まで進む", async () => {
    const { userId, listId } = await createFixtureList();
    createdUserIds.push(userId);

    const rrule =
      "DTSTART;TZID=Asia/Tokyo:20251101T090000\nRRULE:FREQ=DAILY;INTERVAL=1";
    const scheduleId = await insertSchedule({
      listId,
      rrule,
      created: new Date("2025-11-01T00:00:00.000Z"),
    });

    const now = new Date("2026-01-01T00:00:00.000Z");
    await processSchedules(now);

    expect(await countTodoTasks(listId)).toBe(30);

    const db = getDb();
    const rows = await db
      .select({ last_fired: schedules.last_fired })
      .from(schedules)
      .where(eq(schedules.id, scheduleId))
      .limit(1);
    expect(rows[0]!.last_fired?.toISOString()).toBe("2026-01-01T00:00:00.000Z");

    await db
      .update(schedules)
      .set({ enabled: 0 })
      .where(eq(schedules.id, scheduleId));
  });

  it("同一 now での2回目の呼び出しは重複発火しない", async () => {
    const { userId, listId } = await createFixtureList();
    createdUserIds.push(userId);

    const rrule =
      "DTSTART;TZID=Asia/Tokyo:20260101T090000\nRRULE:FREQ=DAILY;INTERVAL=1";
    await insertSchedule({
      listId,
      rrule,
      created: new Date("2026-01-01T00:00:00.000Z"),
    });

    const now = new Date("2026-01-05T00:00:00.000Z");
    await processSchedules(now);
    const firstCount = await countTodoTasks(listId);
    expect(firstCount).toBe(5);

    await processSchedules(now);
    const secondCount = await countTodoTasks(listId);
    expect(secondCount).toBe(firstCount);
  });

  it("DTSTART・TZID・UNTILを含むrruleが正しく保存・復元される", async () => {
    const { userId, listId } = await createFixtureList();
    createdUserIds.push(userId);

    const rrule =
      "DTSTART;TZID=Asia/Tokyo:20260201T090000\n" +
      "RRULE:FREQ=DAILY;INTERVAL=1;UNTIL=20260203T090000Z";
    await insertSchedule({
      listId,
      rrule,
      created: new Date("2026-01-31T00:00:00.000Z"),
    });

    await processSchedules(new Date("2026-03-01T00:00:00.000Z"));

    expect(await countTodoTasks(listId)).toBe(3);
  });

  it.each([
    { time: "145900", lastFired: "2026-01-03T05:59:00.000Z" },
    { time: "150000", lastFired: "2026-01-03T06:00:00.000Z" },
    { time: "180000", lastFired: "2026-01-03T09:00:00.000Z" },
    { time: "235900", lastFired: "2026-01-03T14:59:00.000Z" },
    { time: "000000", lastFired: "2026-01-02T15:00:00.000Z" },
  ])(
    "終了日を指定した予定（日本時間$time）は、終了日の分まで生成し、翌日の分は生成しない",
    async ({ time, lastFired }) => {
      const { userId, listId } = await createFixtureList();
      createdUserIds.push(userId);

      const scheduleId = await insertSchedule({
        listId,
        rrule:
          `DTSTART;TZID=Asia/Tokyo:20260101T${time}\n` +
          "RRULE:FREQ=DAILY;UNTIL=20260103T145959Z",
        created: new Date("2025-12-31T00:00:00.000Z"),
      });

      await processSchedules(new Date("2026-01-10T00:00:00.000Z"));

      expect(await countTodoTasks(listId)).toBe(3);
      expect(await getLastFired(scheduleId)).toBe(lastFired);
    },
  );

  it("終了日の前日の分で止まっている予定は、終了日の分だけをさかのぼって生成する", async () => {
    const { userId, listId } = await createFixtureList();
    createdUserIds.push(userId);

    await insertSchedule({
      listId,
      rrule:
        "DTSTART;TZID=Asia/Tokyo:20260101T180000\n" +
        "RRULE:FREQ=DAILY;UNTIL=20260103T145959Z",
      created: new Date("2025-12-31T00:00:00.000Z"),
      lastFired: new Date("2026-01-02T09:00:00.000Z"),
    });

    const now = new Date("2026-01-10T00:00:00.000Z");
    await processSchedules(now);
    expect(await countTodoTasks(listId)).toBe(1);

    await processSchedules(now);
    expect(await countTodoTasks(listId)).toBe(1);
  });

  it("時刻帯の変換前に9時間遅れで記録されたlast_firedから、重複も欠落もなく生成する", async () => {
    const { userId, listId } = await createFixtureList();
    createdUserIds.push(userId);

    const rrule =
      "DTSTART;TZID=Asia/Tokyo:20251201T090000\nRRULE:FREQ=DAILY;INTERVAL=1";
    const scheduleId = await insertSchedule({
      listId,
      rrule,
      created: new Date("2025-12-01T00:00:00.000Z"),
      lastFired: new Date("2025-12-04T09:00:00.000Z"),
    });

    const now = new Date("2025-12-06T00:30:00.000Z");
    await processSchedules(now);
    expect(await countTodoTasks(listId)).toBe(2);
    expect(await getLastFired(scheduleId)).toBe("2025-12-06T00:00:00.000Z");

    await processSchedules(now);
    expect(await countTodoTasks(listId)).toBe(2);
  });

  it.each([
    {
      label: "週次（毎週月曜の日本時間9:00）",
      rrule:
        "DTSTART;TZID=Asia/Tokyo:20251201T090000\nRRULE:FREQ=WEEKLY;BYDAY=MO",
      created: "2025-11-30T00:00:00.000Z",
      now: "2025-12-15T00:00:00.000Z",
      expectedCount: 3,
      expectedLastFired: "2025-12-15T00:00:00.000Z",
    },
    {
      label: "月次（毎月15日の日本時間9:00）",
      rrule: "DTSTART;TZID=Asia/Tokyo:20250915T090000\nRRULE:FREQ=MONTHLY",
      created: "2025-09-01T00:00:00.000Z",
      now: "2025-11-15T00:00:00.000Z",
      expectedCount: 3,
      expectedLastFired: "2025-11-15T00:00:00.000Z",
    },
  ])(
    "last_fired未設定の予定（$label）を日本時間で生成し、last_firedへ真の時刻を記録する",
    async ({ rrule, created, now, expectedCount, expectedLastFired }) => {
      const { userId, listId } = await createFixtureList();
      createdUserIds.push(userId);

      const scheduleId = await insertSchedule({
        listId,
        rrule,
        created: new Date(created),
      });

      await processSchedules(new Date(now));
      expect(await countTodoTasks(listId)).toBe(expectedCount);
      expect(await getLastFired(scheduleId)).toBe(expectedLastFired);
    },
  );

  it.each([
    { label: "削除", expected: [] },
    { label: "無効化", expected: [] },
    { label: "リストごと削除", expected: [] },
    { label: "別の時刻へ変更", expected: ["変更後", "変更後"] },
  ])(
    "候補を読んだ後に変わった予定は、古い内容のタスクを作らない（$label）",
    async ({ label, expected }) => {
      const { userId, listId } = await createFixtureList();
      createdUserIds.push(userId);
      const scheduleId = await insertSchedule({
        listId,
        rrule: "DTSTART;TZID=Asia/Tokyo:20260101T090000\nRRULE:FREQ=DAILY",
        created: new Date("2026-01-01T00:00:00.000Z"),
      });
      const isTarget = eq(schedules.id, scheduleId);

      let running: Promise<boolean> | undefined;
      try {
        await getDb().transaction(async (blocker) => {
          await blocker
            .select({ id: lists.id })
            .from(lists)
            .where(eq(lists.id, listId))
            .for("update");
          running = processSchedules(new Date("2026-01-05T00:00:00.000Z"));
          await waitForRunningQuery(
            (query) =>
              query.includes(`\`list\`.\`id\` = ${listId}`) &&
              query.endsWith("for update"),
          );
          if (label === "無効化") {
            await blocker.update(schedules).set({ enabled: 0 }).where(isTarget);
          } else if (label === "別の時刻へ変更") {
            await blocker
              .update(schedules)
              .set({
                title: "変更後",
                rrule:
                  "DTSTART;TZID=Asia/Tokyo:20260104T080000\nRRULE:FREQ=DAILY",
              })
              .where(isTarget);
          } else {
            await blocker.delete(schedules).where(isTarget);
            if (label === "リストごと削除") {
              await blocker.delete(lists).where(eq(lists.id, listId));
            }
          }
        });
      } finally {
        await running;
      }

      expect(
        (
          await getDb()
            .select({ text: tasks.text })
            .from(tasks)
            .where(eq(tasks.list_id, listId))
        ).map(({ text }) => text),
      ).toEqual(expected);
    },
  );

  it.each([
    "FREQ=YEARLY;INTERVAL=1;BYMONTH=null;BYMONTHDAY=1",
    "FREQ=YEARLY;INTERVAL=1;BYMONTH=1;BYMONTHDAY=null",
    "FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=null",
  ])(
    "月か日が空欄のまま保存された予定（%s）は、発火せず定期処理の失敗にもしない",
    async (blank) => {
      const { userId, listId } = await createFixtureList();
      createdUserIds.push(userId);
      const scheduleId = await insertSchedule({
        listId,
        rrule: `DTSTART;TZID=Asia/Tokyo:20260101T090000\nRRULE:${blank}`,
        created: new Date("2026-01-01T00:00:00.000Z"),
      });

      await processSchedules(new Date("2027-06-01T00:00:00.000Z"));

      expect(await countTodoTasks(listId)).toBe(0);
      expect(vi.mocked(console.error)).not.toHaveBeenCalledWith(
        expect.stringContaining(`id=${scheduleId} `),
      );
    },
  );

  it.each([
    "DTSTART:INVALID\nRRULE:FREQ=DAILY",
    "DTSTART;TZID=Asia/Tokyo:20200101T000000\nRRULE:FREQ=SECONDLY",
  ])(
    "計算できないルール（%s）が1件あっても、他の予定は発火する",
    async (rrule) => {
      const { userId, listId } = await createFixtureList();
      createdUserIds.push(userId);

      await insertSchedule({
        listId,
        rrule,
        created: new Date("2026-01-01T00:00:00.000Z"),
      });
      const validRrule =
        "DTSTART;TZID=Asia/Tokyo:20260101T090000\nRRULE:FREQ=DAILY;INTERVAL=1";
      await insertSchedule({
        listId,
        rrule: validRrule,
        created: new Date("2026-01-01T00:00:00.000Z"),
      });

      await processSchedules(new Date("2026-01-05T00:00:00.000Z"));

      expect(await countTodoTasks(listId)).toBe(5);
    },
  );
});
