import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, expect, it, vi } from "vitest";

import { ApiError } from "../api-errors";
import {
  cleanupFixtures,
  createFixtureUser,
  createFixtureTask,
  createFixtureList,
  describeDb,
  waitForRunningQuery,
} from "../db-test-helpers";
import { getDb } from "../db";
import { attachments, lists, schedules, tasks } from "../schema";
import { createAttachment, downloadAttachment } from "./attachments";
import { createSchedule, listSchedules } from "./schedules";
import {
  clearList,
  createList,
  deleteList,
  listLists,
  mergeLists,
  renameList,
} from "./lists";
import {
  createTask,
  listActiveTasks,
  listTasks,
  reorderArchivePage,
  reorderTasks,
  restoreTask,
  updateTask,
} from "./tasks";

const rrule = "DTSTART;TZID=Asia/Tokyo:20260101T090000\nRRULE:FREQ=DAILY";

describeDb("リストの更新・削除・統合", () => {
  const userIds: number[] = [];
  afterAll(async () => cleanupFixtures(userIds));

  it("タスク追加後のリストとタスク一覧が同じUTCの更新日時を返す", async () => {
    const userId = await createFixtureUser();
    userIds.push(userId);
    const listId = await createList(userId, "更新日時");
    const before = await listTasks(userId, listId, "active");
    expect.assert(before.status === 200);
    const start = Date.now();
    const taskId = await createTask(userId, listId, "追加");
    const end = Date.now();
    const [list] = await listLists(userId, "active");
    const updated = Date.parse(list.lastUpdated);
    expect(updated).toBeGreaterThanOrEqual(start - 1000);
    expect(updated).toBeLessThanOrEqual(end + 1000);
    await expect(
      listTasks(userId, listId, "active", before.lastModified),
    ).resolves.toMatchObject({
      status: 200,
      data: [{ id: taskId }],
      lastModified: list.lastUpdated,
    });
  });

  it("リストの行ロックを待った並べ替えも、先に確定した更新日時を指定して取得できる", async () => {
    const { userId, listId } = await createFixtureList();
    userIds.push(userId);
    const first = await createTask(userId, listId, "先に作成");
    const second = await createTask(userId, listId, "後に作成");
    const db = getDb();
    await db
      .update(tasks)
      .set({ status: "archived" })
      .where(eq(tasks.list_id, listId));
    const previous = new Date((Math.floor(Date.now() / 1000) + 60) * 1000);
    let reorder: Promise<void> | undefined;
    try {
      await db.transaction(async (tx) => {
        await tx
          .update(lists)
          .set({ last_updated: previous })
          .where(eq(lists.id, listId));
        reorder = reorderArchivePage(userId, {
          listId,
          page: 0,
          change: { kind: "reorder", taskIds: [first, second] },
        });
        void reorder.catch(() => {});
        await waitForRunningQuery(
          (query) =>
            query.startsWith("update `list` set `last_updated`") &&
            query.endsWith(`where \`list\`.\`id\` = ${listId}`),
        );
      });
    } finally {
      await reorder;
    }
    const [row] = await db.select().from(lists).where(eq(lists.id, listId));
    expect.soft(row.last_updated.getTime()).toBeGreaterThan(previous.getTime());
    const read = (since: Date) =>
      listTasks(userId, listId, "archived", since.toISOString());
    await expect(read(previous)).resolves.toMatchObject({
      status: 200,
      data: [{ id: first }, { id: second }],
      lastModified: row.last_updated.toISOString(),
    });
    await expect(read(row.last_updated)).resolves.toEqual({ status: 304 });
  });

  it("指定リストの完了済みタスクだけをアーカイブする", async () => {
    const own = await createFixtureList();
    const other = await createFixtureList();
    userIds.push(own.userId, other.userId);
    const first = await createTask(own.userId, own.listId, "完了1");
    const active = await createTask(own.userId, own.listId, "未完了");
    const second = await createTask(own.userId, own.listId, "完了2");
    const foreign = await createTask(other.userId, other.listId, "他人の完了");
    const completed = { status: "completed", keepOrder: true } as const;
    await updateTask(own.userId, own.listId, first, completed);
    await updateTask(own.userId, own.listId, second, completed);
    await updateTask(other.userId, other.listId, foreign, completed);

    await expect(clearList(other.userId, own.listId)).rejects.toThrow(
      "not_found_or_forbidden",
    );
    await clearList(own.userId, own.listId);
    const rows = await getDb()
      .select({ id: tasks.id, status: tasks.status })
      .from(tasks)
      .where(inArray(tasks.id, [first, active, second, foreign]))
      .orderBy(tasks.id);
    expect(rows).toEqual([
      { id: first, status: "archived" },
      { id: active, status: "active" },
      { id: second, status: "archived" },
      { id: foreign, status: "completed" },
    ]);
  });

  it("RESTRICTの下で添付・タスク・定期TODOを先に削除し、他の所有者の削除と再削除は何もしない", async () => {
    const own = await createFixtureTask();
    const other = await createFixtureList();
    userIds.push(own.userId, other.userId);
    const { attachmentId } = await createAttachment({
      userId: own.userId,
      taskId: own.taskId,
      filename: "保持.txt",
      mimeType: "text/plain",
      data: Buffer.from("内容").toString("base64"),
    });
    const schedule = await createSchedule(own.userId, {
      listId: own.listId,
      title: "定期",
      rrule,
    });
    await deleteList(other.userId, own.listId);
    expect(
      await downloadAttachment({ userId: own.userId, attachmentId }),
    ).toMatchObject({ filename: "保持.txt" });
    await deleteList(own.userId, own.listId);
    await deleteList(own.userId, own.listId);
    for (const [table, id] of [
      [lists, own.listId],
      [tasks, own.taskId],
      [attachments, attachmentId],
      [schedules, schedule.id],
    ] as const) {
      expect(
        await getDb()
          .select({ id: table.id })
          .from(table)
          .where(eq(table.id, id)),
      ).toHaveLength(0);
    }
  });

  it("updated順で統合し、添付のtask参照と定期TODOを移動先へ保つ", async () => {
    const source = await createFixtureTask();
    const target = await createFixtureList(source.userId);
    userIds.push(source.userId);
    const targetTask = await createTask(source.userId, target.listId, "移動先");
    const { attachmentId } = await createAttachment({
      userId: source.userId,
      taskId: source.taskId,
      filename: "統合.txt",
      mimeType: "text/plain",
      data: "eA==",
    });
    const schedule = await createSchedule(source.userId, {
      listId: source.listId,
      title: "移動する定期",
      rrule,
    });
    await getDb()
      .update(tasks)
      .set({ updated: new Date("2026-01-02T00:00:00Z") })
      .where(eq(tasks.id, source.taskId));
    await getDb()
      .update(tasks)
      .set({ updated: new Date("2026-01-01T00:00:00Z") })
      .where(eq(tasks.id, targetTask));
    await mergeLists(source.userId, source.listId, target.listId);
    const rows = await getDb()
      .select()
      .from(tasks)
      .where(inArray(tasks.id, [source.taskId, targetTask]))
      .orderBy(tasks.sort_order);
    expect(rows.map((row) => [row.id, row.list_id, row.sort_order])).toEqual([
      [source.taskId, target.listId, 0],
      [targetTask, target.listId, 1000],
    ]);
    expect(
      await getDb().select().from(lists).where(eq(lists.id, source.listId)),
    ).toHaveLength(0);
    expect(await listSchedules(source.userId, target.listId)).toMatchObject([
      { id: schedule.id, listId: target.listId },
    ]);
    expect(
      await downloadAttachment({ userId: source.userId, attachmentId }),
    ).toMatchObject({ filename: "統合.txt" });
    await expect(
      mergeLists(source.userId, target.listId, target.listId),
    ).rejects.toThrow("same_list");
    await getDb()
      .update(lists)
      .set({ status: "archived" })
      .where(eq(lists.id, target.listId));
    const newSource = await createFixtureList(source.userId);
    await expect(
      mergeLists(source.userId, newSource.listId, target.listId),
    ).rejects.toThrow("list_not_active");
    expect(
      await getDb().select().from(lists).where(eq(lists.id, newSource.listId)),
    ).toHaveLength(1);
  });

  it.each([0, 1, 2])(
    "統合前の一覧に差分を反映すると統合後の全件と一致する（統合先に%d件）",
    async (count) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        vi.setSystemTime(new Date("2026-01-02T00:00:00Z"));
        const source = await createFixtureTask();
        const { userId } = source;
        userIds.push(userId);
        const target = await createFixtureList(userId);
        const targetIds: number[] = [];
        for (let i = 0; i < count; i++) {
          const updated = new Date(
            i === 0 ? "2026-01-01T00:00:00Z" : "2026-01-03T00:00:00Z",
          );
          const [{ id }] = await getDb()
            .insert(tasks)
            .values({
              list_id: target.listId,
              text: `統合先${i}`,
              sort_order: i * 1000,
              created: updated,
              updated,
            })
            .$returningId();
          targetIds.push(id);
        }

        const mergedAt = new Date("2026-01-04T00:00:00Z");
        vi.setSystemTime(mergedAt);
        const before = await listActiveTasks(userId);
        await mergeLists(userId, source.listId, target.listId);
        const delta = await listActiveTasks(
          userId,
          new Date(before.serverTime),
        );
        const full = await listActiveTasks(userId);
        const combined = new Map(
          [...before.tasks, ...delta.tasks].map((task) => [task.id, task]),
        );
        expect(combined).toEqual(new Map(full.tasks.map((t) => [t.id, t])));

        const expected =
          count === 2
            ? [targetIds[0], source.taskId, targetIds[1]]
            : [source.taskId, ...targetIds];
        const ordered = full.tasks.toSorted(
          (a, b) => a.sortOrder - b.sortOrder,
        );
        expect(ordered).toMatchObject(
          expected.map((id, i) => ({
            id,
            listId: target.listId,
            sortOrder: i * 1000,
            updated:
              count === 2 && i === 0
                ? "2026-01-01T00:00:00.000Z"
                : mergedAt.toISOString(),
          })),
        );
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("統合末尾の削除が失敗すると、タスク・定期TODO・リストの更新を全て戻す", async () => {
    const source = await createFixtureTask();
    const target = await createFixtureList(source.userId);
    userIds.push(source.userId);
    await createTask(source.userId, target.listId, "移動先");
    await createSchedule(source.userId, {
      listId: source.listId,
      title: "定期",
      rrule,
    });
    const db = getDb();
    const originalTasks = await db
      .select()
      .from(tasks)
      .where(inArray(tasks.list_id, [source.listId, target.listId]))
      .orderBy(tasks.id);
    const originalSchedules = await listSchedules(source.userId, source.listId);
    const originalLists = await db
      .select()
      .from(lists)
      .where(inArray(lists.id, [source.listId, target.listId]))
      .orderBy(lists.id);
    const blocker = sql.identifier(
      `test_merge_${randomUUID().replaceAll("-", "")}`,
    );
    await db.execute(
      sql`CREATE TABLE ${blocker} (list_id int NOT NULL, FOREIGN KEY (list_id) REFERENCES ${lists} (id) ON DELETE RESTRICT)`,
    );
    try {
      await db.execute(
        sql`INSERT INTO ${blocker} (list_id) VALUES (${source.listId})`,
      );
      await expect(
        mergeLists(source.userId, source.listId, target.listId),
      ).rejects.toThrow();
      expect(
        await db
          .select()
          .from(tasks)
          .where(inArray(tasks.list_id, [source.listId, target.listId]))
          .orderBy(tasks.id),
      ).toEqual(originalTasks);
      expect(await listSchedules(source.userId, source.listId)).toEqual(
        originalSchedules,
      );
      expect(
        await db
          .select()
          .from(lists)
          .where(inArray(lists.id, [source.listId, target.listId]))
          .orderBy(lists.id),
      ).toEqual(originalLists);
    } finally {
      await db.execute(sql`DROP TABLE ${blocker}`);
    }
  });

  it.each([true, false])(
    "同じタスクの移動とリスト統合は直列実行と同じ結果になる (移動を先に開始: %s)",
    async (startMoveFirst) => {
      const source = await createFixtureTask();
      const target = await createFixtureList(source.userId);
      userIds.push(source.userId);
      const targetTask = await createTask(
        source.userId,
        target.listId,
        "移動先",
      );
      const move = () =>
        updateTask(source.userId, source.listId, source.taskId, {
          moveTo: target.listId,
          keepOrder: true,
        });
      const merge = () =>
        mergeLists(source.userId, source.listId, target.listId);
      const [first, second] = startMoveFirst ? [move, merge] : [merge, move];
      const results = await Promise.allSettled([first(), second()]);
      const [moveResult, mergeResult] = startMoveFirst
        ? results
        : results.toReversed();
      if (mergeResult.status === "rejected") throw mergeResult.reason;
      if (moveResult.status === "rejected") {
        expect(moveResult.reason).toBeInstanceOf(ApiError);
        expect(moveResult.reason).toMatchObject({
          message: expect.stringMatching(
            /^(not_found_or_forbidden|task_not_found)$/,
          ),
        });
      }
      expect(
        await getDb()
          .select({ id: tasks.id, listId: tasks.list_id })
          .from(tasks)
          .where(inArray(tasks.id, [source.taskId, targetTask]))
          .orderBy(tasks.id),
      ).toEqual([
        { id: source.taskId, listId: target.listId },
        { id: targetTask, listId: target.listId },
      ]);
      expect(
        await getDb().select().from(lists).where(eq(lists.id, source.listId)),
      ).toHaveLength(0);
    },
  );

  it.each(["追加", "移動"])(
    "候補取得後に統合元へ%sされたタスクも統合する",
    async (operation) => {
      const source = await createFixtureTask();
      const target = await createFixtureList(source.userId);
      const third = await createFixtureTask(source.userId);
      userIds.push(source.userId);
      const db = getDb();
      let merge: Promise<void> | undefined;
      let insertedId: number | undefined;

      try {
        await db.transaction(async (blocker) => {
          await blocker
            .select({ id: tasks.id })
            .from(tasks, { forceIndex: "PRIMARY" })
            .where(eq(tasks.id, source.taskId))
            .for("update");
          merge = mergeLists(source.userId, source.listId, target.listId);
          void merge.catch(() => {});

          const blockedQuery = `where \`task\`.\`id\` = ${source.taskId} for update`;
          await waitForRunningQuery((query) => query.includes(blockedQuery));

          if (operation === "追加") {
            insertedId = await createTask(source.userId, source.listId, "追加");
          } else {
            await updateTask(source.userId, third.listId, third.taskId, {
              moveTo: source.listId,
              keepOrder: true,
            });
            insertedId = third.taskId;
          }
        });
      } finally {
        await merge;
      }

      expect(insertedId).toBeDefined();
      expect(
        await db
          .select({ id: tasks.id, listId: tasks.list_id })
          .from(tasks)
          .where(inArray(tasks.id, [source.taskId, insertedId!]))
          .orderBy(tasks.id),
      ).toEqual([
        { id: source.taskId, listId: target.listId },
        { id: insertedId, listId: target.listId },
      ]);
      expect(
        await db.select().from(lists).where(eq(lists.id, source.listId)),
      ).toHaveLength(0);
    },
  );

  it("統合が先に進むと重なって開始した追加と移動は対象不在となる", async () => {
    const source = await createFixtureTask();
    const target = await createFixtureList(source.userId);
    const third = await createFixtureTask(source.userId);
    userIds.push(source.userId);
    const schedule = await createSchedule(source.userId, {
      listId: source.listId,
      title: "同時操作の予定",
      rrule,
    });
    const db = getDb();
    let merge: Promise<void> | undefined;
    let actions: Promise<PromiseSettledResult<number | void>[]> | undefined;
    try {
      await db.transaction(async (blocker) => {
        await blocker
          .select({ id: schedules.id })
          .from(schedules)
          .where(eq(schedules.id, schedule.id))
          .for("update");
        merge = mergeLists(source.userId, source.listId, target.listId);
        void merge.catch(() => {});

        await waitForRunningQuery(
          (query) =>
            query.startsWith("update `schedule` ") &&
            query.includes(`where \`schedule\`.\`list_id\` = ${source.listId}`),
        );
        actions = Promise.allSettled([
          createTask(source.userId, source.listId, "統合に重なる追加"),
          updateTask(source.userId, third.listId, third.taskId, {
            moveTo: source.listId,
            keepOrder: true,
          }),
        ]);
        await waitForRunningQuery(
          (query) =>
            query.includes(`\`list\`.\`id\` = ${source.listId} and`) &&
            query.endsWith("for update"),
          2,
        );
      });
    } finally {
      await merge;
      await actions;
    }
    for (const result of (await actions) ?? []) {
      expect(result).toMatchObject({
        status: "rejected",
        reason: { code: "not_found_or_forbidden" },
      });
    }
    expect(await actions).toHaveLength(2);
    expect(
      await db.select().from(lists).where(eq(lists.id, source.listId)),
    ).toHaveLength(0);
    expect(await listSchedules(source.userId, target.listId)).toMatchObject([
      { id: schedule.id, listId: target.listId },
    ]);
    expect(
      await db
        .select({ id: tasks.id, listId: tasks.list_id })
        .from(tasks)
        .where(inArray(tasks.list_id, [target.listId, third.listId]))
        .orderBy(tasks.id),
    ).toEqual([
      { id: source.taskId, listId: target.listId },
      { id: third.taskId, listId: third.listId },
    ]);
  });

  type Target = Awaited<ReturnType<typeof createFixtureTask>>;
  const attachmentNames = async ({ userId, listId }: Target) => {
    const { data } = await listTasks(userId, listId, "all");
    return data?.flatMap((task) => task.attachments.map((a) => a.filename));
  };
  const taskStatus = async ({ taskId }: Target) =>
    (await getDb().select().from(tasks).where(eq(tasks.id, taskId)))[0]?.status;
  const listRow = async ({ listId }: Target) =>
    (await getDb().select().from(lists).where(eq(lists.id, listId)))[0];

  it.each<{
    name: string;
    status?: "completed" | "archived";
    run: (target: Target) => Promise<unknown>;
    read: (target: Target) => Promise<unknown>;
    expected: unknown;
  }>([
    {
      name: "添付の追加",
      run: ({ userId, taskId }) =>
        createAttachment({
          userId,
          taskId,
          filename: "added.txt",
          mimeType: "text/plain",
          data: Buffer.from("added").toString("base64"),
        }),
      read: attachmentNames,
      expected: ["added.txt"],
    },
    {
      name: "リストの改名",
      run: ({ userId, listId }) => renameList(userId, listId, "改名後"),
      read: async (target) => (await listRow(target))?.title,
      expected: "改名後",
    },
    {
      name: "完了済みタスクの非表示",
      status: "completed",
      run: ({ userId, listId }) => clearList(userId, listId),
      read: taskStatus,
      expected: "archived",
    },
    {
      name: "タスクの復元",
      status: "archived",
      run: ({ userId, listId, taskId }) => restoreTask(userId, listId, taskId),
      read: taskStatus,
      expected: "completed",
    },
    {
      name: "タスクの並べ替え",
      run: ({ userId, listId, taskId }) =>
        reorderTasks(userId, listId, [taskId]),
      read: taskStatus,
      expected: "active",
    },
    {
      name: "リストの削除",
      run: ({ userId, listId }) => deleteList(userId, listId),
      read: listRow,
      expected: undefined,
    },
  ])(
    "同じリストへのタスク追加の確定を待った操作も成功する: $name",
    async ({ status, run, read, expected }) => {
      const target = await createFixtureTask();
      const { userId, listId, taskId } = target;
      userIds.push(userId);
      if (status) {
        await getDb().update(tasks).set({ status }).where(eq(tasks.id, taskId));
      }
      let operation: Promise<unknown> | undefined;
      try {
        await getDb().transaction(async (blocker) => {
          await createTask(userId, listId, "先に追加", [], "normal", blocker);
          operation = run(target);
          void operation.catch(() => {});
          await waitForRunningQuery(
            (query) =>
              (query.startsWith("update ") || query.endsWith("for update")) &&
              (query.includes(`\`list\`.\`id\` = ${listId}`) ||
                query.includes(`\`task\`.\`list_id\` = ${listId}`)),
          );
        });
      } finally {
        await operation;
      }
      expect(await read(target)).toEqual(expected);
    },
  );

  it("削除がタスクを確保した後に追加されたタスクも、リストと一緒に削除する", async () => {
    const target = await createFixtureTask();
    const { userId, listId } = target;
    userIds.push(userId);
    let deletion: Promise<void> | undefined;
    try {
      await getDb().transaction(async (blocker) => {
        await blocker
          .select({ id: lists.id })
          .from(lists)
          .where(eq(lists.id, listId))
          .for("update");
        deletion = deleteList(userId, listId);
        void deletion.catch(() => {});
        await waitForRunningQuery(
          (query) =>
            query.includes(`\`list\`.\`id\` = ${listId}`) &&
            (query.startsWith("delete ") || query.endsWith("for update")),
        );
        await createTask(userId, listId, "後から追加", [], "normal", blocker);
      });
    } finally {
      await deletion;
    }
    expect(await listRow(target)).toBeUndefined();
    expect(
      await getDb().select().from(tasks).where(eq(tasks.list_id, listId)),
    ).toEqual([]);
  });
});
