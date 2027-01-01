import { eq } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";

import { processCalorieAutoRecords } from "../calorie-scheduler";
import { getDb } from "../db";
import { calorieAutoRecords, calorieItems, calorieRecords } from "../schema";
import {
  bulkCreateCalorieRecords,
  bulkDeleteCalorieRecords,
  createCalorieAutoRecord,
  createCalorieItem,
  createCalorieRecord,
  deleteCalorieAutoRecord,
  deleteCalorieRecord,
  deleteCalorieItem,
  getAllCalorieRecords,
  getCalorieAutoRecords,
  getCalorieItems,
  importCalorieItems,
  getCalorieRecords,
  importCalorieRecords,
  updateCalorieAutoRecord,
  updateCalorieItem,
  updateCalorieRecord,
} from "./calories-crud";
import { getCalorieSummary } from "./calories-summary";

import {
  createFixtureUser,
  cleanupFixtures,
  describeDb,
  waitForRunningQuery,
} from "../db-test-helpers";

async function createFixtureItem(userId: number, name: string) {
  await createCalorieItem(userId, { name, kcal: 100, note: "" });
  const item = (await getCalorieItems(userId)).find(
    (candidate) => candidate.name === name,
  );
  if (!item) throw new Error("品目を作成できません");
  return item;
}

describeDb("カロリー計算API", () => {
  const userIds: number[] = [];

  afterAll(async () => {
    await cleanupFixtures(userIds);
  });

  it("同じ要求IDの記録・自動記録の追加は1件だけ登録し、要求IDが無い・異なる追加と他の利用者の同じ要求IDは別に登録する", async () => {
    const userId = await createFixtureUser();
    const otherUserId = await createFixtureUser();
    userIds.push(userId, otherUserId);
    const item = await createFixtureItem(userId, "要求ID");
    const otherItem = await createFixtureItem(otherUserId, "要求ID");
    const requestId = "6f1c1f8e-2b0a-4c6e-9f61-3c1a2b9d4e70";
    const record = {
      consumedAt: "2026/09/01 12:00",
      itemId: item.id,
      quantity: 1,
      tzOffsetMinutes: 540,
    };
    const autoRecord = {
      timeOfDay: "08:00",
      itemId: item.id,
      quantity: 1,
      enabled: true,
      tzOffsetMinutes: 540,
    };
    for (let i = 0; i < 2; i++) {
      await createCalorieRecord(userId, { ...record, requestId });
      await createCalorieAutoRecord(userId, { ...autoRecord, requestId });
    }
    await createCalorieRecord(userId, record);
    await createCalorieRecord(userId, record);
    await createCalorieRecord(userId, {
      ...record,
      requestId: "0b7e8f2a-6c1d-4e3f-8a9b-1c2d3e4f5a6b",
    });
    await createCalorieRecord(otherUserId, {
      ...record,
      itemId: otherItem.id,
      requestId,
    });

    expect(await getAllCalorieRecords(userId)).toHaveLength(4);
    expect(await getCalorieAutoRecords(userId)).toHaveLength(1);
    expect(await getAllCalorieRecords(otherUserId)).toHaveLength(1);
  });

  it("同じ要求IDの品目の追加は送り直しても成功して1件だけ登録し、別の要求の同名の追加は名前の重複として拒否する", async () => {
    const userId = await createFixtureUser();
    userIds.push(userId);
    const input = { name: "要求ID品目", kcal: 100, note: "" };
    const requestId = "3d2c1b0a-9e8f-4a7b-8c6d-5e4f3a2b1c0d";
    await createCalorieItem(userId, { ...input, requestId });
    await createCalorieItem(userId, { ...input, requestId });
    await expect(
      createCalorieItem(userId, {
        ...input,
        requestId: "9a8b7c6d-5e4f-4a3b-8c1d-0e9f8a7b6c5d",
      }),
    ).rejects.toThrow("calorie_item_name_conflict");
    await expect(createCalorieItem(userId, input)).rejects.toThrow(
      "calorie_item_name_conflict",
    );
    expect(await getCalorieItems(userId)).toHaveLength(1);
  });

  it("文字が少しでも違う品目名は別の品目として追加とCSVの取り込みができ、表は大文字小文字や濁点を区別しない順に並ぶ", async () => {
    const userId = await createFixtureUser();
    userIds.push(userId);
    for (const name of ["banana", "Apple", "はは", "Cherry"])
      await createCalorieItem(userId, { name, kcal: 100, note: "" });

    await createCalorieItem(userId, { name: "ぱぱ", kcal: 200, note: "" });
    expect(
      await importCalorieItems(userId, [
        { name: "apple", kcal: 300, note: "" },
        { name: "Apple ", kcal: 400, note: "" },
        { name: "ハハ", kcal: 500, note: "" },
      ]),
    ).toEqual({ added: 3, updated: 0 });

    const items = await getCalorieItems(userId);
    const kcalByName = new Map(items.map((item) => [item.name, item.kcal]));
    expect(kcalByName.get("Apple")).toBe(100);
    expect(kcalByName.get("はは")).toBe(100);
    expect(kcalByName.size).toBe(8);
    // pyfltr: allow-comment — 照合順序`utf8mb4_uca1400_ai_ci`で同順位になる名前の組の中は、順を問わない。
    const rank = (name: string) =>
      [
        ["Apple", "apple", "Apple "],
        ["banana"],
        ["Cherry"],
        ["はは", "ぱぱ", "ハハ"],
      ].findIndex((group) => group.includes(name));
    expect(items.map((item) => rank(item.name))).toEqual([
      0, 0, 0, 1, 2, 3, 3, 3,
    ]);

    await importCalorieRecords(
      userId,
      ["Apple", "apple"].map((item_name, index) => ({
        consumed_at: `2026/09/01 1${index}:00`,
        item_name,
        quantity: 1,
        temporary: false,
      })),
      { tzOffsetMinutes: 0 },
    );
    expect(await getAllCalorieRecords(userId)).toMatchObject([
      { itemName: "apple", totalKcal: 300 },
      { itemName: "Apple", totalKcal: 100 },
    ]);
  });

  it("品目名変更後も記録が同じ品目を参照する", async () => {
    const userId = await createFixtureUser();
    userIds.push(userId);
    await createCalorieItem(userId, { name: "旧名称", kcal: 100, note: "" });
    const [item] = await getCalorieItems(userId);
    await createCalorieRecord(userId, {
      consumedAt: "2026/09/01 12:00",
      itemId: item.id,
      quantity: 2,
      tzOffsetMinutes: 0,
    });

    await updateCalorieItem(userId, {
      itemId: item.id,
      name: "新名称",
      kcal: 125,
      note: "変更済み",
    });

    expect(await getAllCalorieRecords(userId)).toMatchObject([
      { itemId: item.id, itemName: "新名称", totalKcal: 250 },
    ]);
  });

  it("一時項目は品目と掛け算せず、同名の品目を後から作成しても一時項目のまま一覧と集計へ含める", async () => {
    const userId = await createFixtureUser();
    userIds.push(userId);
    await createCalorieRecord(userId, {
      consumedAt: "2026/08/31 12:00",
      temporaryName: "外食",
      quantity: 850,
      tzOffsetMinutes: 0,
    });
    const item = await createFixtureItem(userId, "外食");
    await createCalorieRecord(userId, {
      consumedAt: "2026/08/31 18:00",
      itemId: item.id,
      quantity: 2,
      tzOffsetMinutes: 0,
    });

    expect(await getAllCalorieRecords(userId)).toMatchObject([
      {
        itemId: item.id,
        itemName: "外食",
        totalKcal: 200,
        temporary: false,
      },
      {
        itemId: null,
        itemName: "外食",
        itemKcal: null,
        quantity: 850,
        totalKcal: 850,
        temporary: true,
      },
    ]);
    const summary = await getCalorieSummary(
      userId,
      0,
      new Date("2026-09-01T12:00:00.000Z"),
    );
    expect(summary.periods.map((period) => period.dailyKcal)).toEqual([
      407, 150, 38,
    ]);

    const [converted] = await getAllCalorieRecords(userId);
    await updateCalorieRecord(userId, {
      recordId: converted.id,
      consumedAt: "2026/08/31 18:00",
      temporaryName: "外食",
      quantity: 200,
      tzOffsetMinutes: 0,
    });
    await importCalorieRecords(
      userId,
      [
        {
          consumed_at: "2026/08/30 12:00",
          item_name: "未登録の間食",
          quantity: 300,
          temporary: true,
        },
      ],
      { tzOffsetMinutes: 0 },
    );
    expect(await getAllCalorieRecords(userId)).toMatchObject([
      { itemId: null, totalKcal: 200, temporary: true },
      { itemId: null, totalKcal: 850, temporary: true },
      { itemName: "未登録の間食", totalKcal: 300, temporary: true },
    ]);
  });

  it("同名の品目の追加と同名への変更を名前の重複として拒否する", async () => {
    const userId = await createFixtureUser();
    userIds.push(userId);
    await createCalorieItem(userId, { name: "既存", kcal: 100, note: "" });
    const other = await createFixtureItem(userId, "別名");

    await expect(
      createCalorieItem(userId, { name: "既存", kcal: 1, note: "" }),
    ).rejects.toThrow("calorie_item_name_conflict");
    await expect(
      updateCalorieItem(userId, {
        itemId: other.id,
        name: "既存",
        kcal: 1,
        note: "",
      }),
    ).rejects.toThrow("calorie_item_name_conflict");
  });

  it.each([
    ["2026-03-20", -240, "2026/02/18", "2026/02/19", -300],
    ["2026-11-20", -300, "2026/10/21", "2026/10/22", -240],
  ] as const)(
    "夏時間の切り替えをまたぐ%sの記録を現地の0時で分ける",
    async (date, offset, previous, first, tzOffsetMinutes) => {
      const userId = await createFixtureUser();
      userIds.push(userId);
      for (const [consumedAt, quantity] of [
        [previous + " 23:59", 1],
        [first + " 00:00", 2],
        [first + " 00:01", 3],
      ] as const)
        await createCalorieRecord(userId, {
          consumedAt,
          temporaryName: "食品",
          quantity,
          tzOffsetMinutes,
        });
      const list = async (windowOffset: number) =>
        (
          await getCalorieRecords(
            userId,
            {
              windowOffset,
              tzOffsetMinutes: offset,
              timeZone: "America/New_York",
            },
            new Date(date + "T16:00Z"),
          )
        ).records.map((row) => row.quantity);
      expect(await list(0)).toEqual([3, 2]);
      expect(await list(1)).toEqual([1]);
    },
  );
  it("30日窓を端点込みで分割し、最新の窓だけに未来の記録を含め、全記録取得は窓外も含める", async () => {
    const userId = await createFixtureUser();
    userIds.push(userId);
    await createCalorieItem(userId, { name: "食品", kcal: 10, note: "" });
    const [item] = await getCalorieItems(userId);
    for (const consumedAt of [
      "2026/09/02 01:00",
      "2026/09/01 00:00",
      "2026/08/03 00:00",
      "2026/08/02 23:59",
    ]) {
      await createCalorieRecord(userId, {
        consumedAt,
        itemId: item.id,
        quantity: 1,
        tzOffsetMinutes: 0,
      });
    }

    const first = await getCalorieRecords(
      userId,
      { windowOffset: 0, tzOffsetMinutes: 0 },
      new Date("2026-09-01T12:00:00.000Z"),
    );
    const previous = await getCalorieRecords(
      userId,
      { windowOffset: 1, tzOffsetMinutes: 0 },
      new Date("2026-09-01T12:00:00.000Z"),
    );
    expect(first.range).toEqual({
      start: new Date("2026-08-03T00:00:00.000Z"),
      endExclusive: new Date("2026-09-02T00:00:00.000Z"),
    });
    expect(previous.range.endExclusive).toEqual(first.range.start);
    expect(first.records.map((record) => record.consumedAt)).toEqual([
      "2026-09-02T01:00:00.000Z",
      "2026-09-01T00:00:00.000Z",
      "2026-08-03T00:00:00.000Z",
    ]);
    expect(previous.records.map((record) => record.consumedAt)).toEqual([
      "2026-08-02T23:59:00.000Z",
    ]);
    expect(await getAllCalorieRecords(userId)).toHaveLength(4);
  });

  it("期間の境界ちょうどの記録を平均へ含める", async () => {
    const userId = await createFixtureUser();
    userIds.push(userId);
    await createCalorieItem(userId, { name: "食品", kcal: 100, note: "" });
    const [item] = await getCalorieItems(userId);
    for (const consumedAt of [
      "2026/08/31 12:00",
      "2026/08/25 12:00",
      "2026/08/04 12:00",
    ]) {
      await createCalorieRecord(userId, {
        consumedAt,
        itemId: item.id,
        quantity: 1,
        tzOffsetMinutes: 0,
      });
    }

    const summary = await getCalorieSummary(
      userId,
      0,
      new Date("2026-09-01T12:00:00.000Z"),
    );
    expect(summary.goalKcal).toBe(1615);
    expect(summary.periods.map((period) => period.dailyKcal)).toEqual([
      37, 29, 11,
    ]);
  });

  it("未来の記録があれば、最も未来の自分の記録の日時を基準に集計する", async () => {
    const userId = await createFixtureUser();
    const otherUserId = await createFixtureUser();
    userIds.push(userId, otherUserId);
    const add = (owner: number, consumedAt: string, quantity: number) =>
      createCalorieRecord(owner, {
        consumedAt,
        temporaryName: "食事",
        quantity,
        tzOffsetMinutes: 0,
      });
    const now = new Date("2026-09-01T12:00:00.000Z");
    const summarize = async () => {
      const { periods, achievement } = await getCalorieSummary(userId, 0, now);
      return {
        kcal: periods.map((period) => period.dailyKcal),
        remaining: achievement.todayRemainingKcal,
        latestDay: achievement.days.at(-1)?.date,
      };
    };
    await add(otherUserId, "2026/09/10 12:00", 900);
    await add(userId, "2026/09/01 12:00", 700);
    const current = {
      kcal: [700, 100, 25],
      remaining: 915,
      latestDay: "2026/08/31",
    };
    expect(await summarize()).toEqual(current);

    await add(userId, "2026/09/01 18:00", 700);
    expect(await summarize()).toEqual({
      kcal: [1245, 200, 50],
      remaining: 215,
      latestDay: "2026/08/31",
    });

    await add(userId, "2026/09/02 12:00", 280);
    expect(await summarize()).toEqual({
      kcal: [868, 240, 60],
      remaining: 1335,
      latestDay: "2026/09/01",
    });

    for (const record of (await getAllCalorieRecords(userId)).slice(0, 2))
      await deleteCalorieRecord(userId, record.id);
    expect(await summarize()).toEqual(current);
  });

  it("未知品目を含む記録CSVは1行も反映しない", async () => {
    const userId = await createFixtureUser();
    const otherUserId = await createFixtureUser();
    userIds.push(userId, otherUserId);
    await createFixtureItem(otherUserId, "未知");
    await createCalorieItem(userId, { name: "既知", kcal: 10, note: "" });

    await expect(
      importCalorieRecords(
        userId,
        [
          {
            consumed_at: "2026/09/01 10:00",
            item_name: "既知",
            quantity: 1,
            temporary: false,
          },
          {
            consumed_at: "2026/09/01 11:00",
            item_name: "未知",
            quantity: 1,
            temporary: false,
          },
        ],
        { tzOffsetMinutes: 0 },
      ),
    ).rejects.toThrow("calorie_csv_unknown_item");
    expect(await getAllCalorieRecords(userId)).toHaveLength(0);
    expect(
      await getDb()
        .select({ id: calorieRecords.id })
        .from(calorieRecords)
        .where(eq(calorieRecords.user_id, userId)),
    ).toHaveLength(0);
  });

  it("期間の各日の指定時刻へ記録を追加し、逆順の期間では追加しない", async () => {
    const userId = await createFixtureUser();
    userIds.push(userId);
    const item = await createFixtureItem(userId, "朝食");
    const input = {
      startDate: "2026/09/01",
      endDate: "2026/09/03",
      timeOfDay: "07:30",
      itemId: item.id,
      quantity: 2,
      tzOffsetMinutes: 540,
    };

    expect(await bulkCreateCalorieRecords(userId, input)).toEqual({
      added: 3,
    });
    expect(
      (await getAllCalorieRecords(userId)).map((record) => [
        record.consumedAt,
        record.quantity,
      ]),
    ).toEqual([
      ["2026-09-02T22:30:00.000Z", 2],
      ["2026-09-01T22:30:00.000Z", 2],
      ["2026-08-31T22:30:00.000Z", 2],
    ]);

    expect(
      await bulkCreateCalorieRecords(userId, {
        ...input,
        startDate: "2026/09/03",
        endDate: "2026/09/02",
      }),
    ).toEqual({ added: 0 });
    expect(await getAllCalorieRecords(userId)).toHaveLength(3);
  });

  it("期間内の指定品目の記録だけを一括削除する", async () => {
    const userId = await createFixtureUser();
    const otherUserId = await createFixtureUser();
    userIds.push(userId, otherUserId);
    const target = await createFixtureItem(userId, "対象");
    const other = await createFixtureItem(userId, "別品目");
    const otherUsersItem = await createFixtureItem(otherUserId, "対象");
    const record = (itemId: number, consumedAt: string) => ({
      consumedAt,
      itemId,
      quantity: 1,
      tzOffsetMinutes: 540,
    });
    for (const consumedAt of [
      "2026/08/31 23:59",
      "2026/09/01 00:00",
      "2026/09/03 23:59",
      "2026/09/04 00:00",
    ]) {
      await createCalorieRecord(userId, record(target.id, consumedAt));
    }
    await createCalorieRecord(userId, record(other.id, "2026/09/02 12:00"));
    await createCalorieRecord(
      otherUserId,
      record(otherUsersItem.id, "2026/09/02 12:00"),
    );

    expect(
      await bulkDeleteCalorieRecords(userId, {
        startDate: "2026/09/01",
        endDate: "2026/09/03",
        itemId: target.id,
        tzOffsetMinutes: 540,
      }),
    ).toEqual({ deleted: 2 });
    expect(
      (await getAllCalorieRecords(userId)).map((row) => [
        row.itemName,
        row.consumedAt,
      ]),
    ).toEqual([
      ["対象", "2026-09-03T15:00:00.000Z"],
      ["別品目", "2026-09-02T03:00:00.000Z"],
      ["対象", "2026-08-31T14:59:00.000Z"],
    ]);
    expect(await getAllCalorieRecords(otherUserId)).toHaveLength(1);
  });

  it("自動記録は過ぎた時刻ごとに1回だけ記録し、OFFの間は記録も遡りもしない", async () => {
    const userId = await createFixtureUser();
    userIds.push(userId);
    const item = await createFixtureItem(userId, "牛乳");
    await createCalorieAutoRecord(
      userId,
      {
        timeOfDay: "08:00",
        itemId: item.id,
        quantity: 2,
        enabled: true,
        tzOffsetMinutes: 540,
      },
      new Date("2026-08-01T00:00:00.000Z"),
    );
    const [autoRecord] = await getCalorieAutoRecords(userId);
    expect(autoRecord).toMatchObject({
      timeOfDay: "08:00",
      itemName: "牛乳",
      quantity: 2,
      enabled: true,
    });
    const consumedAts = async () =>
      (await getAllCalorieRecords(userId)).map((row) => row.consumedAt).sort();

    await processCalorieAutoRecords(new Date("2026-08-01T22:59:00.000Z"));
    expect(await consumedAts()).toEqual([]);

    const firstRun = new Date("2026-08-01T23:00:00.000Z");
    expect((await processCalorieAutoRecords(firstRun)).userIds).toContain(
      userId,
    );
    await processCalorieAutoRecords(firstRun);
    expect(await consumedAts()).toEqual(["2026-08-01T23:00:00.000Z"]);

    await processCalorieAutoRecords(new Date("2026-08-04T23:30:00.000Z"));
    expect(await consumedAts()).toEqual([
      "2026-08-01T23:00:00.000Z",
      "2026-08-02T23:00:00.000Z",
      "2026-08-03T23:00:00.000Z",
      "2026-08-04T23:00:00.000Z",
    ]);

    const update = (enabled: boolean, now: string) =>
      updateCalorieAutoRecord(
        userId,
        {
          autoRecordId: autoRecord.id,
          timeOfDay: "08:00",
          itemId: item.id,
          quantity: 2,
          enabled,
          tzOffsetMinutes: 540,
        },
        new Date(now),
      );
    await update(false, "2026-08-05T00:00:00.000Z");
    await processCalorieAutoRecords(new Date("2026-08-08T00:00:00.000Z"));
    await update(true, "2026-08-08T00:00:00.000Z");
    await processCalorieAutoRecords(new Date("2026-08-08T00:00:00.000Z"));
    expect(await consumedAts()).toHaveLength(4);

    await processCalorieAutoRecords(new Date("2026-08-08T23:00:00.000Z"));
    expect((await consumedAts()).at(-1)).toBe("2026-08-08T23:00:00.000Z");
    expect(await consumedAts()).toHaveLength(5);
    expect(
      (await getAllCalorieRecords(userId)).map(({ quantity }) => quantity),
    ).toEqual(Array(5).fill(2));

    await deleteCalorieAutoRecord(userId, autoRecord.id);
    expect(await getCalorieAutoRecords(userId)).toEqual([]);
  });

  it.each(["削除", "無効化", "時刻変更"])(
    "候補を読んだ後に自動記録を%sしたら、古い設定の記録を作らず、変更後の次回の時刻を保つ",
    async (operation) => {
      const userId = await createFixtureUser();
      userIds.push(userId);
      const item = await createFixtureItem(userId, "牛乳");
      await createCalorieAutoRecord(
        userId,
        {
          timeOfDay: "08:00",
          itemId: item.id,
          quantity: 1,
          enabled: true,
          tzOffsetMinutes: 540,
        },
        new Date("2026-08-01T00:00:00.000Z"),
      );
      const [autoRecord] = await getCalorieAutoRecords(userId);
      const isTarget = eq(calorieAutoRecords.id, autoRecord.id);
      const changedNextRunAt = new Date("2026-08-02T03:00:00.000Z");

      let running: ReturnType<typeof processCalorieAutoRecords> | undefined;
      try {
        await getDb().transaction(async (blocker) => {
          await blocker
            .select({ id: calorieAutoRecords.id })
            .from(calorieAutoRecords)
            .where(isTarget)
            .for("update");
          running = processCalorieAutoRecords(
            new Date("2026-08-01T23:00:00.000Z"),
          );
          await waitForRunningQuery((query) =>
            query.includes(`\`calorie_auto_record\`.\`id\` = ${autoRecord.id}`),
          );
          if (operation === "削除") {
            await blocker.delete(calorieAutoRecords).where(isTarget);
          } else {
            await blocker
              .update(calorieAutoRecords)
              .set({
                next_run_at: changedNextRunAt,
                ...(operation === "無効化"
                  ? { enabled: 0 }
                  : { time_of_day: "12:00" }),
              })
              .where(isTarget);
          }
        });
      } finally {
        await running;
      }

      expect((await running)?.userIds).not.toContain(userId);
      expect(await getAllCalorieRecords(userId)).toEqual([]);
      expect(
        await getDb()
          .select({ nextRunAt: calorieAutoRecords.next_run_at })
          .from(calorieAutoRecords)
          .where(isTarget),
      ).toEqual(operation === "削除" ? [] : [{ nextRunAt: changedNextRunAt }]);
    },
  );

  it("自動記録は保存した地域の現地の時刻に、時差が変わった後も追加する", async () => {
    const userId = await createFixtureUser();
    userIds.push(userId);
    const item = await createFixtureItem(userId, "牛乳");
    const input = {
      timeOfDay: "08:00",
      itemId: item.id,
      quantity: 1,
      enabled: true,
      tzOffsetMinutes: -300,
    };
    const before = new Date("2026-03-07T12:00:00.000Z");
    const run = (now: string) => processCalorieAutoRecords(new Date(now));
    const consumedAts = async () =>
      (await getAllCalorieRecords(userId)).map((row) => row.consumedAt).sort();

    await createCalorieAutoRecord(userId, input, before);
    await getDb()
      .update(calorieAutoRecords)
      .set({ time_zone: null })
      .where(eq(calorieAutoRecords.user_id, userId));
    await run("2026-03-08T13:00:00.000Z");
    expect(await consumedAts()).toEqual([
      "2026-03-07T13:00:00.000Z",
      "2026-03-08T13:00:00.000Z",
    ]);

    const [rule] = await getCalorieAutoRecords(userId);
    await updateCalorieAutoRecord(
      userId,
      {
        ...input,
        autoRecordId: rule.id,
        tzOffsetMinutes: -240,
        timeZone: "America/New_York",
      },
      new Date("2026-10-31T13:00:00.000Z"),
    );
    await run("2026-11-02T13:00:00.000Z");
    expect((await consumedAts()).slice(2)).toEqual([
      "2026-11-01T13:00:00.000Z",
      "2026-11-02T13:00:00.000Z",
    ]);
  });

  it("一括操作とCSVの取り込みは、日付ごとの現地の時差で変換する", async () => {
    const userId = await createFixtureUser();
    userIds.push(userId);
    const item = await createFixtureItem(userId, "牛乳");
    const zone = { tzOffsetMinutes: -240, timeZone: "America/New_York" };
    await bulkCreateCalorieRecords(userId, {
      startDate: "2026/03/07",
      endDate: "2026/03/08",
      timeOfDay: "23:30",
      itemId: item.id,
      quantity: 1,
      ...zone,
    });
    await importCalorieRecords(
      userId,
      ["2026/03/07 00:00", "2026/03/09 00:00"].map((consumed_at) => ({
        consumed_at,
        item_name: "牛乳",
        quantity: 1,
        temporary: false,
      })),
      zone,
    );
    const consumedAts = async () =>
      (await getAllCalorieRecords(userId)).map((row) => row.consumedAt).sort();
    expect(await consumedAts()).toEqual([
      "2026-03-07T05:00:00.000Z",
      "2026-03-08T04:30:00.000Z",
      "2026-03-09T03:30:00.000Z",
      "2026-03-09T04:00:00.000Z",
    ]);
    await bulkDeleteCalorieRecords(userId, {
      startDate: "2026/03/08",
      endDate: "2026/03/08",
      itemId: item.id,
      ...zone,
    });
    expect(await consumedAts()).toEqual([
      "2026-03-07T05:00:00.000Z",
      "2026-03-08T04:30:00.000Z",
      "2026-03-09T04:00:00.000Z",
    ]);
  });

  it("記録と自動記録のどちらからも使われていない自分の品目だけを削除できる", async () => {
    const userId = await createFixtureUser();
    const otherUserId = await createFixtureUser();
    userIds.push(userId, otherUserId);
    const unused = await createFixtureItem(userId, "未使用");
    const usedByRecord = await createFixtureItem(userId, "記録で使用");
    const usedByAutoRecord = await createFixtureItem(userId, "自動記録で使用");
    const otherUsersItem = await createFixtureItem(otherUserId, "他人の品目");
    await createCalorieRecord(userId, {
      consumedAt: "2026/09/01 12:00",
      itemId: usedByRecord.id,
      quantity: 1,
      tzOffsetMinutes: 540,
    });
    await createCalorieAutoRecord(userId, {
      timeOfDay: "08:00",
      itemId: usedByAutoRecord.id,
      quantity: 1,
      enabled: true,
      tzOffsetMinutes: 540,
    });

    await deleteCalorieItem(userId, unused.id);
    for (const item of [usedByRecord, usedByAutoRecord]) {
      await expect(deleteCalorieItem(userId, item.id)).rejects.toThrow(
        "calorie_item_in_use",
      );
    }
    await deleteCalorieItem(userId, otherUsersItem.id);
    await deleteCalorieItem(userId, unused.id);
    expect((await getCalorieItems(userId)).map((item) => item.name)).toEqual(
      expect.arrayContaining(["記録で使用", "自動記録で使用"]),
    );
    expect(await getCalorieItems(userId)).toHaveLength(2);
    expect(await getCalorieItems(otherUserId)).toHaveLength(1);
  });

  it("他の利用者の品目と自動記録設定を操作できない", async () => {
    const userId = await createFixtureUser();
    const otherUserId = await createFixtureUser();
    userIds.push(userId, otherUserId);
    const otherUsersItem = await createFixtureItem(otherUserId, "他人の品目");
    const input = {
      timeOfDay: "08:00",
      itemId: otherUsersItem.id,
      quantity: 1,
      enabled: true,
      tzOffsetMinutes: 540,
    };
    await expect(createCalorieAutoRecord(userId, input)).rejects.toThrow(
      "calorie_item_not_found",
    );
    await expect(
      bulkDeleteCalorieRecords(userId, {
        startDate: "2026/09/01",
        endDate: "2026/09/01",
        itemId: otherUsersItem.id,
        tzOffsetMinutes: 540,
      }),
    ).rejects.toThrow("calorie_item_not_found");

    await createCalorieAutoRecord(otherUserId, input);
    const [otherUsersRule] = await getCalorieAutoRecords(otherUserId);
    const ownItem = await createFixtureItem(userId, "自分の品目");
    await expect(
      updateCalorieAutoRecord(userId, {
        ...input,
        itemId: ownItem.id,
        autoRecordId: otherUsersRule.id,
      }),
    ).rejects.toThrow("calorie_auto_record_not_found");
    await deleteCalorieAutoRecord(userId, otherUsersRule.id);
    expect(await getCalorieAutoRecords(otherUserId)).toHaveLength(1);
  });

  it("品目の件数は全期間の記録と無効な自動記録も数え、他人の削除要求は何も変えない", async () => {
    const userId = await createFixtureUser();
    const otherUserId = await createFixtureUser();
    userIds.push(userId, otherUserId);
    const used = await createFixtureItem(userId, "使用品目");
    const unused = await createFixtureItem(userId, "未使用品目");
    for (const consumedAt of ["2025/01/01 12:00", "2026/09/01 12:00"]) {
      await createCalorieRecord(userId, {
        consumedAt,
        itemId: used.id,
        quantity: 1,
        tzOffsetMinutes: 0,
      });
    }
    await createCalorieRecord(userId, {
      consumedAt: "2026/09/01 13:00",
      temporaryName: "使用品目",
      quantity: 100,
      tzOffsetMinutes: 0,
    });
    await createCalorieAutoRecord(userId, {
      itemId: used.id,
      timeOfDay: "08:00",
      quantity: 1,
      enabled: false,
      tzOffsetMinutes: 0,
    });
    const counts = () => getCalorieItems(userId);
    expect(await counts()).toEqual(
      expect.arrayContaining([
        { ...used, recordCount: 2, autoRecordCount: 1 },
        { ...unused, recordCount: 0, autoRecordCount: 0 },
      ]),
    );
    const records = await getAllCalorieRecords(userId);
    const [rule] = await getCalorieAutoRecords(userId);
    await deleteCalorieRecord(otherUserId, records[0].id);
    await deleteCalorieAutoRecord(otherUserId, rule.id);
    for (const missingId of [-1, 0]) {
      await deleteCalorieRecord(userId, missingId);
      await deleteCalorieAutoRecord(userId, missingId);
    }
    expect(await getAllCalorieRecords(userId)).toEqual(records);
    expect(await getCalorieAutoRecords(userId)).toEqual([rule]);
    const regular = records.find((row) => !row.temporary)!;
    await deleteCalorieRecord(userId, regular.id);
    await deleteCalorieRecord(userId, regular.id);
    await deleteCalorieAutoRecord(userId, rule.id);
    await deleteCalorieAutoRecord(userId, rule.id);
    expect((await counts()).find((item) => item.id === used.id)).toMatchObject({
      recordCount: 1,
      autoRecordCount: 0,
    });
  });

  const pendingChanges: {
    name: string;
    apply: (
      tx: Pick<ReturnType<typeof getDb>, "update" | "delete">,
      itemId: number,
    ) => Promise<unknown>;
    result: { added: number; updated: number };
    others: { name: string; kcal: number }[];
  }[] = [
    {
      name: "値の更新",
      apply: (tx, itemId) =>
        tx
          .update(calorieItems)
          .set({ kcal: 200 })
          .where(eq(calorieItems.id, itemId)),
      result: { added: 0, updated: 1 },
      others: [],
    },
    {
      name: "削除",
      apply: (tx, itemId) =>
        tx.delete(calorieItems).where(eq(calorieItems.id, itemId)),
      result: { added: 1, updated: 0 },
      others: [],
    },
    {
      name: "改名",
      apply: (tx, itemId) =>
        tx
          .update(calorieItems)
          .set({ name: "改名後" })
          .where(eq(calorieItems.id, itemId)),
      result: { added: 1, updated: 0 },
      others: [{ name: "改名後", kcal: 100 }],
    },
  ];

  it.each(pendingChanges)(
    "同じ品目の変更の確定を待った取り込みも、CSVの品目を正しい名前で残す: $name",
    async ({ apply, result, others }) => {
      const userId = await createFixtureUser();
      userIds.push(userId);
      const item = await createFixtureItem(userId, "取り込む品目");
      let importing: ReturnType<typeof importCalorieItems> | undefined;
      try {
        await getDb().transaction(async (blocker) => {
          await apply(blocker, item.id);
          importing = importCalorieItems(userId, [
            { name: item.name, kcal: 300, note: "取り込み" },
          ]);
          void importing.catch(() => {});
          await waitForRunningQuery(
            (query) =>
              query.includes("`calorie_item`") &&
              query.includes(`\`user_id\` = ${userId}`) &&
              (query.startsWith("update ") || query.endsWith("for update")),
          );
        });
      } finally {
        await importing;
      }
      expect(await importing).toEqual(result);
      const saved = (await getCalorieItems(userId)).map(({ name, kcal }) => ({
        name,
        kcal,
      }));
      expect(saved).toHaveLength(others.length + 1);
      expect(saved).toEqual(
        expect.arrayContaining([{ name: item.name, kcal: 300 }, ...others]),
      );
    },
  );
});
