import { eq } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";

import {
  cleanupFixtures,
  createFixtureList,
  createFixtureTask,
  createFixtureUser,
  describeDb,
} from "../db-test-helpers";
import { getDb } from "../db";
import { calories } from "../operations/calories";
import { tasks as taskOperations } from "../operations/tasks";
import { tasks } from "../schema";
import {
  deleteCalorieRecord,
  getAllCalorieRecords,
  createCalorieItem,
  getCalorieItems,
} from "./calories-crud";

describeDb("端末から後で届く操作", () => {
  const userIds: number[] = [];
  afterAll(async () => cleanupFixtures(userIds));

  const readTask = async (id: number) =>
    (await getDb().select().from(tasks).where(eq(tasks.id, id)))[0];

  it("同じ操作が同時に、または後から重ねて届いても、タスクを1件だけ追加して同じIDを返す", async () => {
    const { userId, listId } = await createFixtureList();
    userIds.push(userId);
    const input = { listId, text: "追加", requestId: crypto.randomUUID() };
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        taskOperations.create({ userId, tabId: null }, input),
      ),
    );
    results.push(await taskOperations.create({ userId, tabId: null }, input));
    expect(new Set(results.map(({ taskId }) => taskId)).size).toBe(1);
    const rows = await getDb()
      .select()
      .from(tasks)
      .where(eq(tasks.list_id, listId));
    expect(rows).toHaveLength(1);
  });

  it("失敗した操作は記録に残さず、同じIDでやり直せる", async () => {
    const { userId, listId } = await createFixtureList();
    userIds.push(userId);
    const ctx = { userId, tabId: null };
    const requestId = crypto.randomUUID();
    await expect(
      taskOperations.create(ctx, { listId: 0, text: "追加", requestId }),
    ).rejects.toThrow("not_found_or_forbidden");
    await expect(
      taskOperations.create(ctx, { listId, text: "追加", requestId }),
    ).resolves.toMatchObject({ success: true });
  });

  it("送り直した更新は、その後に行われた変更を巻き戻さない", async () => {
    const { userId, listId, taskId } = await createFixtureTask();
    userIds.push(userId);
    const ctx = { userId, tabId: null };
    const first = {
      listId,
      taskId,
      text: "先",
      requestId: crypto.randomUUID(),
    };
    await taskOperations.update(ctx, first);
    await taskOperations.update(ctx, { listId, taskId, text: "後" });
    await taskOperations.update(ctx, first);
    expect((await readTask(taskId)).text).toBe("後");
  });

  it("別の端末だけが変えた項目を残し、自分だけが変えた項目を反映する", async () => {
    const { userId, listId, taskId } = await createFixtureTask();
    const { listId: movedTo } = await createFixtureList(userId);
    userIds.push(userId);
    const ctx = { userId, tabId: null };
    const base = {
      text: "DB試験用タスク",
      status: "active" as const,
      tags: [],
      kind: "normal" as const,
    };
    await taskOperations.update(ctx, {
      listId,
      taskId,
      text: "別の端末の本文",
      tags: [{ name: "別", color: "red" }],
      moveTo: movedTo,
    });
    await taskOperations.update(ctx, {
      listId,
      taskId,
      text: base.text,
      tags: base.tags,
      kind: "todo",
      moveTo: listId,
      status: "completed",
      completed: "2026-01-02T03:04:05.000Z",
      base,
      requestId: crypto.randomUUID(),
    });
    expect(await readTask(taskId)).toMatchObject({
      text: "別の端末の本文",
      tags: '[{"name":"別","color":"red"}]',
      list_id: movedTo,
      kind: "todo",
      status: "completed",
      completed: new Date("2026-01-02T03:04:05.000Z"),
    });
  });

  it("双方が同じ項目を別の値へ変えたら断って何も書かず、上書きを選ぶと反映する", async () => {
    const { userId, listId, taskId } = await createFixtureTask();
    const other = await createFixtureUser();
    userIds.push(userId, other);
    const ctx = { userId, tabId: null };
    await taskOperations.update(ctx, { listId, taskId, text: "別の端末" });
    const mine = {
      listId,
      taskId,
      text: "自分",
      kind: "todo" as const,
      base: {
        text: "DB試験用タスク",
        status: "active" as const,
        tags: [],
        kind: "normal" as const,
      },
      requestId: crypto.randomUUID(),
    };
    await expect(taskOperations.update(ctx, mine)).rejects.toThrow(
      "edit_conflict",
    );
    await expect(taskOperations.get(ctx, { taskId })).resolves.toMatchObject({
      title: "別の端末",
      kind: "normal",
      listTitle: expect.any(String),
    });
    await expect(
      taskOperations.get({ userId: other, tabId: null }, { taskId }),
    ).rejects.toThrow("task_not_found");
    await expect(
      taskOperations.update(
        { userId: other, tabId: null },
        { ...mine, overwrite: true },
      ),
    ).rejects.toThrow("not_found_or_forbidden");
    await taskOperations.update(ctx, { ...mine, overwrite: true });
    expect(await readTask(taskId)).toMatchObject({
      text: "自分",
      kind: "todo",
    });
  });

  it("カロリーの記録も1件だけ追加し、削除後の送り直しで復活させず、変更の衝突を断る", async () => {
    const userId = await createFixtureUser();
    userIds.push(userId);
    const ctx = { userId, tabId: null };
    await createCalorieItem(userId, { name: "米", kcal: 200, note: "" });
    const [item] = await getCalorieItems(userId);
    const input = {
      consumedAt: "2026/09/01 12:00",
      itemId: item.id,
      quantity: 1,
      tzOffsetMinutes: 540,
      requestId: crypto.randomUUID(),
    };
    const { recordId } = await calories.createRecord(ctx, input);
    await expect(calories.createRecord(ctx, input)).resolves.toMatchObject({
      recordId,
    });
    const [created] = await getAllCalorieRecords(userId);
    expect(created.id).toBe(recordId);

    const base = {
      consumedAt: created.consumedAt,
      itemId: item.id,
      temporaryName: null,
      quantity: 1,
    };
    const change = (overrides: object) =>
      calories.updateRecord(ctx, {
        recordId,
        consumedAt: "2026/09/01 12:00",
        itemId: item.id,
        quantity: 1,
        tzOffsetMinutes: 540,
        overwrite: false,
        ...overrides,
      });
    await change({ quantity: 2 });
    await change({ consumedAt: "2026/09/01 13:00", base });
    expect(await getAllCalorieRecords(userId)).toMatchObject([
      { quantity: 2, consumedAt: "2026-09-01T04:00:00.000Z" },
    ]);
    await expect(change({ quantity: 3, base })).rejects.toThrow(
      "edit_conflict",
    );
    await change({ quantity: 3, base, overwrite: true });
    expect(await getAllCalorieRecords(userId)).toMatchObject([{ quantity: 3 }]);

    await deleteCalorieRecord(userId, recordId);
    await calories.createRecord(ctx, input);
    expect(await getAllCalorieRecords(userId)).toEqual([]);
  });
});
