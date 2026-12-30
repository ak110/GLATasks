import { describe, expect, it } from "vitest";
import type { TaskListItem } from "#lib/types.ts";
import type {
  CalorieRecordRow,
  Operation,
  OperationDraft,
} from "./operations.ts";
import {
  describeOperation,
  describeRecord,
  describeTask,
  overlayRecords,
  overlayTasks,
} from "./overlay.ts";
import type { OutboxEntry } from "./outbox.svelte.ts";

const operation = (
  draft: OperationDraft,
  state: Operation["state"] = "queued",
): Operation => ({
  requestId: "00000000-0000-4000-8000-000000000000",
  ...draft,
  userId: 1,
  createdAt: "2026-01-10T00:00:00.000Z",
  state,
  attempts: 0,
});
const task: TaskListItem = {
  _key: 1,
  id: 1,
  listId: 1,
  title: "既存",
  notes: "",
  status: "active",
  kind: "normal",
  tags: [],
  sortOrder: 0,
  updated: "2026-01-01T00:00:00.000Z",
  attachments: [],
};
const base = {
  text: "既存",
  status: "active" as const,
  tags: [],
  kind: "normal" as const,
};
const create = operation({
  kind: "task.create",
  localId: -5,
  input: { listId: 1, text: "新規\n\nメモ" },
});

describe("overlayTasks", () => {
  it.each([1, 2])(
    "保存は同じリストで位置を保ち、移動先では先頭に置く（移動先=%s）",
    (moveTo) => {
      const { rows } = overlayTasks(
        [
          task,
          { ...task, id: 2, _key: 2, sortOrder: 1000 },
          { ...task, id: 3, _key: 3, listId: 2 },
        ],
        [
          {
            operation: operation({
              kind: "task.update",
              target: 2,
              base,
              input: { listId: 1, text: "変更", keepOrder: true, moveTo },
            }),
          },
        ],
      );
      const saved = rows[1];
      expect(saved.listId).toBe(moveTo);
      if (moveTo === 1) expect(saved.sortOrder).toBe(1000);
      else expect(saved.sortOrder).toBeLessThan(rows[2].sortOrder);
    },
  );

  it("未送信の追加と変更を順に重ね、未送信のIDを返す", () => {
    const { rows, unsentIds } = overlayTasks(
      [task],
      [
        { operation: create },
        {
          operation: operation({
            kind: "task.update",
            target: -5,
            input: { listId: 1, status: "running" },
            base,
          }),
        },
        {
          operation: operation({
            kind: "task.update",
            target: 1,
            input: { listId: 1, text: "変更後", keepOrder: true },
            base,
          }),
        },
      ],
    );
    expect(rows).toMatchObject([
      { id: 1, title: "変更後", sortOrder: 0 },
      { id: -5, _key: -5, title: "新規", notes: "メモ", status: "running" },
    ]);
    expect([...unsentIds]).toEqual([-5, 1]);
  });

  it("送信済みの追加は、一覧に入っていれば重ねて表示しない", () => {
    const entry = { operation: create, sentId: 9 };
    expect(overlayTasks([task], [entry]).rows.map(({ id }) => id)).toEqual([
      1, 9,
    ]);
    const { rows, unsentIds } = overlayTasks(
      [task, { ...task, id: 9, _key: 9 }],
      [entry],
    );
    expect(rows.map(({ id }) => id)).toEqual([1, 9]);
    expect(unsentIds.size).toBe(0);
  });

  describe("追加の後に届いた同じ内容の行", () => {
    const waiting = (id: number): TaskListItem => ({
      ...task,
      _key: id,
      id,
      title: "牛乳",
      _added: { afterId: 1, listId: 1, title: "牛乳", notes: "" },
    });
    const arrived = (
      id: number,
      change: Partial<TaskListItem> = {},
    ): TaskListItem => ({
      ...task,
      _key: id,
      id,
      title: "牛乳",
      ...change,
    });
    const ids = (tasks: TaskListItem[]) =>
      overlayTasks(tasks, []).rows.map(({ id }) => id);

    it("仮の行1つにつき1行だけ隠し、どちらの追加が先に届いても仮の行を残す", () => {
      expect(ids([waiting(-5), waiting(-6), arrived(8)])).toEqual([-5, -6]);
      expect(ids([waiting(-5), arrived(8), arrived(9)])).toEqual([-5, 9]);
    });

    it.each([
      ["追加の前からある行", { id: 1 }],
      ["アーカイブ済みの行", { status: "archived" }],
      ["別のリストの行", { listId: 2 }],
      ["メモが違う行", { notes: "低脂肪" }],
    ] satisfies [string, Partial<TaskListItem>][])(
      "%sは隠さない",
      (_name, change) => {
        const other = arrived(7, change);
        expect(ids([other, waiting(-5)])).toEqual([other.id, -5]);
      },
    );

    const queue = (localId: number) => ({
      operation: operation({
        kind: "task.create",
        localId,
        afterId: 1,
        input: { listId: 1, text: "牛乳" },
      }),
    });

    it("同じ内容を続けて追加しても、この端末の追加として確定した行を隠さない", () => {
      const rows = (
        tasks: TaskListItem[],
        entries: OutboxEntry[],
        created: [number, number][],
      ) =>
        overlayTasks(tasks, entries, new Map(created)).rows.map(({ id }) => id);
      const [first, second] = [queue(-5), queue(-6)];
      const sent = { ...first, sentId: 8 };
      expect(rows([], [first, second], [])).toEqual([-5, -6]);
      expect(rows([], [sent, second], [[8, -5]])).toEqual([8, -6]);
      expect(rows([arrived(8)], [first], [[8, -5]])).toEqual([-5]);
      expect(rows([arrived(8)], [second], [[8, -5]])).toEqual([8, -6]);
      expect(rows([arrived(8), arrived(9)], [second], [[8, -5]])).toEqual([
        8, -6,
      ]);
      expect(
        rows(
          [arrived(8), arrived(9)],
          [{ ...second, sentId: 9 }],
          [
            [8, -5],
            [9, -6],
          ],
        ),
      ).toEqual([8, 9]);
    });

    it("未送信の追加を編集しても、追加した時の内容で届いた行を隠す", () => {
      const edit = {
        operation: operation({
          kind: "task.update",
          target: -5,
          input: { listId: 1, text: "牛乳2本\n\n低脂肪", moveTo: 2 },
          base,
        }),
      };
      const { rows, unsentIds } = overlayTasks([arrived(8)], [queue(-5), edit]);
      expect(rows).toMatchObject([
        { id: -5, listId: 2, title: "牛乳2本", notes: "低脂肪" },
      ]);
      expect([...unsentIds]).toEqual([-5]);
    });

    it("未送信に回った追加は、届いた行を隠して未送信の印を残す", () => {
      const entry = queue(-5);
      const tasks = [task, arrived(7)];
      const queued = overlayTasks(tasks, [entry]);
      expect(queued.rows.map(({ id }) => id)).toEqual([1, -5]);
      expect([...queued.unsentIds]).toEqual([-5]);
      const sent = overlayTasks(tasks, [{ ...entry, sentId: 7 }]);
      expect(sent.rows.map(({ id }) => id)).toEqual([1, 7]);
    });
  });

  it("送信中のタスク操作は一覧に重ねるが未送信の印は付けない", () => {
    const sendingCreate = operation(
      {
        kind: "task.create",
        localId: -5,
        input: { listId: 1, text: "送信中" },
      },
      "sending",
    );
    const sendingUpdate = operation(
      {
        kind: "task.update",
        target: 1,
        input: { listId: 1, text: "更新中", keepOrder: true },
        base,
      },
      "sending",
    );
    const { rows, unsentIds } = overlayTasks(
      [task],
      [{ operation: sendingCreate }, { operation: sendingUpdate }],
    );
    expect(rows).toMatchObject([
      { id: 1, title: "更新中" },
      { id: -5, title: "送信中" },
    ]);
    expect(unsentIds.size).toBe(0);
  });

  it("追加応答後の取り直しで実IDの行が届いても_keyを仮IDのまま保つ", () => {
    const fetched: TaskListItem = {
      ...task,
      id: 100,
      _key: 100,
      title: "新規",
    };
    const { rows } = overlayTasks([fetched], [], new Map([[100, -5]]));
    expect(rows).toMatchObject([{ id: 100, _key: -5 }]);
  });

  it("送れなかった変更は、サーバーの今の内容を隠さない", () => {
    const failed = operation(
      {
        kind: "task.update",
        target: 1,
        input: { listId: 1, text: "衝突" },
        base,
      },
      "failed",
    );
    expect(overlayTasks([task], [{ operation: failed }]).rows).toEqual([task]);
  });
});

describe("overlayRecords", () => {
  const record: CalorieRecordRow = {
    id: 1,
    itemId: 2,
    itemName: "米",
    itemKcal: 200,
    consumedAt: "2026-01-09T03:00:00.000Z",
    quantity: 1,
    totalKcal: 200,
    temporary: false,
  };
  const view = { itemName: "米", itemKcal: 200 };
  const window = {
    offset: 0,
    tzOffsetMinutes: 540,
    now: new Date("2026-01-10T03:00:00.000Z"),
  };
  const recordBase = {
    consumedAt: record.consumedAt,
    itemId: 2,
    temporaryName: null,
    quantity: 1,
  };

  it.each([
    ["2026-03-20", -240, "2026/02/19", -300],
    ["2026-11-20", -300, "2026/10/22", -240],
  ] as const)(
    "夏時間の切り替えをまたぐ%sの未送信記録を現地の初日から表示する",
    (date, offset, first, tzOffsetMinutes) => {
      const zone = {
        now: new Date(date + "T16:00Z"),
        tzOffsetMinutes: offset,
        timeZone: "America/New_York",
      };
      const entries = [
        {
          operation: operation({
            kind: "record.create",
            localId: -5,
            input: {
              consumedAt: first + " 00:00",
              itemId: 2,
              quantity: 1,
              tzOffsetMinutes,
            },
            view,
          }),
        },
      ];
      expect(
        overlayRecords([], entries, { ...zone, offset: 0 }).rows,
      ).toMatchObject([{ id: -5 }]);
      const tomorrow = new Date(zone.now.getTime() + 86400000);
      expect(
        overlayRecords([], entries, {
          ...zone,
          now: tomorrow,
          offset: 0,
          period: { startDate: first, endDate: date.replaceAll("-", "/") },
        }).rows,
      ).toMatchObject([{ id: -5 }]);
      expect(
        overlayRecords([], entries, { ...zone, now: tomorrow, offset: 0 }).rows,
      ).toEqual([]);
      expect(overlayRecords([], entries, { ...zone, offset: 1 }).rows).toEqual(
        [],
      );
    },
  );
  it("追加と変更をkcalまで計算して日時の新しい順に重ね、期間の外へ移した記録を除く", () => {
    const add = operation({
      kind: "record.create",
      localId: -5,
      input: {
        consumedAt: "2026/01/10 12:00",
        temporaryName: "菓子",
        quantity: 150,
        tzOffsetMinutes: 540,
      },
      view: { itemName: "菓子", itemKcal: null },
    });
    const change = (consumedAt: string) =>
      operation({
        kind: "record.update",
        target: 1,
        input: { consumedAt, itemId: 2, quantity: 3, tzOffsetMinutes: 540 },
        base: recordBase,
        view,
      });
    const shown = overlayRecords(
      [record],
      [{ operation: add }, { operation: change("2026/01/08 12:00") }],
      window,
    );
    expect(shown.rows).toMatchObject([
      { id: -5, itemName: "菓子", totalKcal: 150, temporary: true },
      { id: 1, quantity: 3, totalKcal: 600 },
    ]);
    expect([...shown.unsentIds]).toEqual([-5, 1]);
    expect(
      overlayRecords(
        [record],
        [{ operation: change("2025/01/08 12:00") }],
        window,
      ).rows,
    ).toEqual([]);
  });
  it("再取得を待つ変更も新しい順に並べる", () => {
    const operationSent = operation({
      kind: "record.update",
      target: 1,
      input: {
        consumedAt: "2026/01/10 12:00",
        itemId: 2,
        quantity: 3,
        tzOffsetMinutes: 540,
      },
      base: recordBase,
      view,
    });
    const shown = overlayRecords(
      [{ ...record, id: 2 }, record],
      [{ operation: operationSent, sentId: 1 }],
      window,
    );
    expect(shown.rows).toMatchObject([{ id: 1, quantity: 3 }, { id: 2 }]);
    expect(shown.unsentIds.size).toBe(0);
  });

  it("有界網羅: 一覧、記録の追加応答、後続の編集と失敗の順序", () => {
    const input = {
      consumedAt: "2026/01/09 12:00",
      itemId: 2,
      quantity: 1,
      tzOffsetMinutes: 540,
    };
    let count = 0;
    for (const loaded of [false, true])
      for (const sent of [false, true])
        for (const first of ["queued", "failed"] as const)
          for (const last of ["queued", "failed"] as const) {
            const add = operation({
              kind: "record.create",
              localId: -5,
              afterId: 1,
              input,
              view,
            });
            const change = (quantity: number, state: "queued" | "failed") =>
              operation(
                {
                  kind: "record.update",
                  target: -5,
                  input: { ...input, quantity },
                  base: recordBase,
                  view,
                },
                state,
              );
            const rows = loaded ? [record, { ...record, id: 2 }] : [record];
            const shown = overlayRecords(
              rows,
              [
                { operation: add, sentId: sent ? 2 : undefined },
                { operation: change(2, first) },
                { operation: change(3, last) },
              ],
              window,
            );
            const quantity = last === "queued" ? 3 : first === "queued" ? 2 : 1;
            expect(shown.rows).toHaveLength(2);
            expect(shown.rows).toContainEqual(record);
            expect(shown.rows.find((row) => row.id !== 1)).toMatchObject({
              id: sent ? 2 : -5,
              quantity,
              totalKcal: 200 * quantity,
            });
            expect(shown.uncounted).toBe(
              first === "queued" || last === "queued" || (!sent && !loaded),
            );
            count++;
          }
    expect(count).toBe(16);
    console.info("記録: 一覧2 × 応答2 × 先行と後続の成否4 =", count);
  });

  it("同じ分に続けて追加した記録は、送信の前後で行の順を変えない", () => {
    const entries = [-1001, -1002].map((localId, i) => ({
      operation: operation({
        kind: "record.create",
        localId,
        input: {
          itemId: 2,
          quantity: i + 3,
          consumedAt: "2026/01/09 12:00",
          tzOffsetMinutes: 540,
        },
        view,
      }),
    }));
    for (const sent of [0, 1, 2])
      expect(
        overlayRecords(
          [record],
          entries.map((entry, i) => ({
            ...entry,
            sentId: i < sent ? i + 2 : undefined,
          })),
          window,
        ).rows.map(({ quantity }) => quantity),
      ).toEqual([4, 3, record.quantity]);
  });

  it("送信済みの追加と仮ID宛ての変更を実IDの1行に重ねる", () => {
    const input = {
      consumedAt: "2026/01/09 12:00",
      itemId: 2,
      quantity: 1,
      tzOffsetMinutes: 540,
    };
    const add = operation({ kind: "record.create", localId: -5, input, view });
    const change = operation({
      kind: "record.update",
      target: -5,
      input: { ...input, quantity: 3 },
      base: recordBase,
      view,
    });
    for (const rows of [[], [record]]) {
      const shown = overlayRecords(
        rows,
        [{ operation: add, sentId: 1 }, { operation: change }],
        window,
      );
      expect(shown.rows).toMatchObject([
        { id: 1, quantity: 3, totalKcal: 600 },
      ]);
      expect([...shown.unsentIds]).toEqual([1]);
    }
  });

  it("今日より後の未送信の記録は、最新の期間だけに先頭から表示する", () => {
    const entries = [
      {
        operation: operation({
          kind: "record.create",
          localId: -5,
          input: {
            consumedAt: "2026/01/12 01:00",
            itemId: 2,
            quantity: 1,
            tzOffsetMinutes: 540,
          },
          view,
        }),
      },
    ];
    expect(
      overlayRecords([record], entries, {
        ...window,
        period: { startDate: "2025/12/12", endDate: "2026/01/10" },
      }).rows.map(({ id }) => id),
    ).toEqual([-5, 1]);
    expect(
      overlayRecords([], entries, {
        ...window,
        offset: 1,
        period: { startDate: "2025/11/12", endDate: "2025/12/11" },
      }).rows,
    ).toEqual([]);
  });
});

describe("別の端末で変えた今の内容", () => {
  it("タスクは本文に、リストと状態と印を添える", () => {
    expect(
      describeTask({
        title: "題名",
        notes: "メモ",
        status: "completed",
        kind: "todo",
        tags: [{ name: "仕事", color: "red" }],
        listTitle: "移動先",
      }),
    ).toBe("題名\n\nメモ\n（リスト: 移動先、完了、TODO、タグ: 仕事）");
  });

  it("記録は日時、名前、単位の付いた数量を示す", () => {
    const record = {
      id: 1,
      itemId: 2,
      itemName: "米",
      itemKcal: 200,
      consumedAt: new Date(2026, 0, 9, 12, 5).toISOString(),
      quantity: 3,
      totalKcal: 600,
      temporary: false,
    };
    expect(describeRecord(record)).toBe("2026/01/09 12:05 米 3個");
    expect(describeRecord({ ...record, temporary: true })).toBe(
      "2026/01/09 12:05 米 3 kcal",
    );
  });
});

describe("describeOperation", () => {
  it("追加と、その後の変更を合わせた内容を返す", () => {
    const later = operation({
      kind: "task.update",
      target: -5,
      input: { listId: 1, text: "新規の変更", status: "completed" },
      base,
    });
    expect(describeOperation(create, [later])).toBe(
      "新規の変更\n（完了にする）",
    );
  });

  it("状態だけの変更は、元の本文と変更を返す", () => {
    expect(
      describeOperation(
        operation({
          kind: "task.update",
          target: 1,
          input: { listId: 1, status: "running" },
          base,
        }),
      ),
    ).toBe("既存\n（実行中にする）");
  });
});
