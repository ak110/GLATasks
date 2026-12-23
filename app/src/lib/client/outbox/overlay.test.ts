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
