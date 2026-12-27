import { describe, expect, it, vi } from "vitest";
import type { TaskListItem } from "#lib/types.ts";
import {
  confirmTaskCreate,
  createTempTaskId,
  mergeActiveTasks,
  sortByTaskOrder,
  filterByList,
  isTempTaskId,
  rewindServerTime,
  trackTaskWrite,
  writingTaskIds,
  type ActiveTasksCache,
} from "#lib/client/tasks/task-cache.ts";

function makeTask(overrides: Partial<TaskListItem> = {}): TaskListItem {
  const id = overrides.id ?? 1;
  return {
    _key: id,
    id,
    listId: 1,
    title: "テストタスク",
    notes: "",
    status: "active",
    kind: "normal",
    tags: [],
    sortOrder: 0,
    updated: "2024-01-01T00:00:00.000Z",
    attachments: [],
    ...overrides,
  };
}

describe("仮ID", () => {
  it("現在時刻の負値を仮IDとして採番する", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1700000000000);
    expect(createTempTaskId()).toBe(-1700000000000);
    now.mockRestore();
  });

  it.each([
    [-1, true],
    [0, true],
    [1, false],
  ])("ID %s の仮ID判定は %s になる", (id, expected) => {
    expect(isTempTaskId(id)).toBe(expected);
  });
});

describe("confirmTaskCreate", () => {
  const other = makeTask({ id: 1 });
  const local = makeTask({ id: -5, title: "追加" });
  const fetched = makeTask({ id: 7, title: "追加", sortOrder: -1 });

  it.each([
    ["応答だけが届いた", [other, local], [other, { ...local, id: 7 }]],
    [
      "同じタスクが先に届いていた",
      [other, local, fetched],
      [other, { ...fetched, _key: -5 }],
    ],
    ["仮の行がもう無い", [other, fetched], [other, fetched]],
  ])("%s時も1行だけを残す", (_name, tasks, expected) => {
    expect(confirmTaskCreate(tasks, -5, 7)).toEqual(expected);
  });
});

describe("mergeActiveTasks", () => {
  it("prev が undefined の場合は応答タスクをそのまま採用する", () => {
    const result = mergeActiveTasks(undefined, {
      tasks: [makeTask({ id: 1 }), makeTask({ id: 2 })],
      serverTime: "2024-01-02T01:00:00.000Z",
      mode: "full",
    });
    expect(result.tasks.map((t) => t.id)).toEqual([1, 2]);
    expect(result.serverTime).toBe("2024-01-02T01:00:00.000Z");
  });

  it("full モードはサーバー応答で全件上書きする", () => {
    const prev: ActiveTasksCache = {
      tasks: [makeTask({ id: 1 }), makeTask({ id: 2 })],
      serverTime: "2024-01-01T00:00:00.000Z",
    };
    const result = mergeActiveTasks(prev, {
      tasks: [makeTask({ id: 3 })],
      serverTime: "2024-01-02T01:00:00.000Z",
      mode: "full",
    });
    expect(result.tasks.map((t) => t.id)).toEqual([3]);
    expect(result.serverTime).toBe("2024-01-02T01:00:00.000Z");
  });

  it("範囲を変えても未送信の移動元を残し、確定後は移動先の1件に置き換える", () => {
    const serverTime = "2026-01-01T00:00:00Z";
    const before = makeTask({ id: 5, listId: 1, status: "archived" });
    const retained = mergeActiveTasks(
      { tasks: [before], serverTime },
      { tasks: [], serverTime, mode: "full" },
      new Set(),
      new Set([5]),
    );
    expect(retained.tasks).toEqual([before]);
    const moved = { ...before, listId: 2 };
    expect(
      mergeActiveTasks(retained, { tasks: [moved], serverTime, mode: "delta" })
        .tasks,
    ).toEqual([moved]);
  });

  it("delta モードは既存タスクを upsert し新規タスクを追加する", () => {
    const prev: ActiveTasksCache = {
      tasks: [makeTask({ id: 1, title: "旧タイトル" }), makeTask({ id: 2 })],
      serverTime: "2024-01-01T00:00:00.000Z",
    };
    const result = mergeActiveTasks(prev, {
      tasks: [makeTask({ id: 1, title: "新タイトル" }), makeTask({ id: 3 })],
      serverTime: "2024-01-02T01:00:00.000Z",
      mode: "delta",
    });
    expect(result.tasks.map((t) => t.id)).toEqual([1, 2, 3]);
    expect(result.tasks.find((t) => t.id === 1)?.title).toBe("新タイトル");
    expect(result.serverTime).toBe("2024-01-02T01:00:00.000Z");
  });

  it("delta モードで prev が undefined の場合は応答タスクをそのまま採用する", () => {
    const result = mergeActiveTasks(undefined, {
      tasks: [makeTask({ id: 1 }), makeTask({ id: 2 })],
      serverTime: "2024-01-02T01:00:00.000Z",
      mode: "delta",
    });
    expect(result.tasks.map((t) => t.id)).toEqual([1, 2]);
  });

  it("delta モードのupsertでは prev 側の _key を保持する", () => {
    const tempKey = -1700000000000;
    const prev: ActiveTasksCache = {
      tasks: [makeTask({ id: 10, _key: tempKey, title: "旧" })],
      serverTime: "2024-01-01T00:00:00.000Z",
    };
    const result = mergeActiveTasks(prev, {
      tasks: [makeTask({ id: 10, _key: 10, title: "新" })],
      serverTime: "2024-01-02T01:00:00.000Z",
      mode: "delta",
    });
    expect(result.tasks).toHaveLength(1);
    expect(result.tasks[0]._key).toBe(tempKey);
    expect(result.tasks[0].title).toBe("新");
  });
});

describe("sortByTaskOrder", () => {
  it("sortOrder 昇順に並べる", () => {
    const tasks = [
      makeTask({ id: 1, sortOrder: 2000 }),
      makeTask({ id: 2, sortOrder: 1000 }),
      makeTask({ id: 3, sortOrder: 3000 }),
    ];
    const sorted = sortByTaskOrder(tasks);
    expect(sorted.map((t) => t.id)).toEqual([2, 1, 3]);
  });

  it("sortOrder が同値の場合は id 昇順に並べる", () => {
    const tasks = [
      makeTask({ id: 3, sortOrder: 1000 }),
      makeTask({ id: 1, sortOrder: 1000 }),
      makeTask({ id: 2, sortOrder: 1000 }),
    ];
    const sorted = sortByTaskOrder(tasks);
    expect(sorted.map((t) => t.id)).toEqual([1, 2, 3]);
  });

  it("元の配列を変更しない", () => {
    const tasks = [
      makeTask({ id: 2, sortOrder: 2000 }),
      makeTask({ id: 1, sortOrder: 1000 }),
    ];
    sortByTaskOrder(tasks);
    expect(tasks[0].id).toBe(2);
  });
});

describe("filterByList", () => {
  it("listId で抽出する", () => {
    const tasks = [
      makeTask({ id: 1, listId: 1 }),
      makeTask({ id: 2, listId: 2 }),
    ];
    const result = filterByList(tasks, 1, "all");
    expect(result.map((t) => t.id)).toEqual([1]);
  });

  it("showType=active は archived 以外を返す", () => {
    const tasks = [
      makeTask({ id: 1, status: "active" }),
      makeTask({ id: 2, status: "completed" }),
      makeTask({ id: 3, status: "archived" }),
    ];
    const result = filterByList(tasks, 1, "active");
    expect(result.map((t) => t.id)).toEqual([1, 2]);
  });

  it("showType=archived は archived のみを返す", () => {
    const tasks = [
      makeTask({ id: 1, status: "active" }),
      makeTask({ id: 2, status: "archived" }),
    ];
    const result = filterByList(tasks, 1, "archived");
    expect(result.map((t) => t.id)).toEqual([2]);
  });

  it("showType=all は全件を返す", () => {
    const tasks = [
      makeTask({ id: 1, status: "active" }),
      makeTask({ id: 2, status: "archived" }),
    ];
    const result = filterByList(tasks, 1, "all");
    expect(result.map((t) => t.id)).toEqual([1, 2]);
  });
});

describe("書き込み中のタスクと基準時刻の巻き戻し", () => {
  it("書き込みが確定するまで差分の値で上書きせず、確定後は差分の値を採用する", async () => {
    const prev: ActiveTasksCache = {
      tasks: [makeTask({ id: 1, title: "楽観的" }), makeTask({ id: 2 })],
      serverTime: "2024-01-01T00:00:00.000Z",
    };
    const response = {
      tasks: [
        makeTask({ id: 1, title: "確定前" }),
        makeTask({ id: 2, title: "他の変更" }),
      ],
      serverTime: "2024-01-01T00:00:00.000Z",
      mode: "delta" as const,
    };
    const write = Promise.withResolvers<void>();
    const pending = trackTaskWrite([1], () => write.promise);

    const during = mergeActiveTasks(prev, response, writingTaskIds());
    expect(during.tasks.map((t) => t.title)).toEqual(["楽観的", "他の変更"]);

    write.resolve();
    await pending;
    expect(writingTaskIds().size).toBe(0);
    const after = mergeActiveTasks(prev, response, writingTaskIds());
    expect(after.tasks.map((t) => t.title)).toEqual(["確定前", "他の変更"]);
  });

  it("書き込みが失敗しても書き込み中の印を外す", async () => {
    await expect(
      trackTaskWrite([3], () => Promise.reject(new Error("失敗"))),
    ).rejects.toThrow("失敗");
    expect(writingTaskIds().has(3)).toBe(false);
  });

  it("基準時刻は戻す方向にだけ書き換える", () => {
    const cache: ActiveTasksCache = {
      tasks: [],
      serverTime: "2024-01-01T00:00:00.000Z",
    };
    expect(
      rewindServerTime(cache, "2023-12-31T23:59:00.000Z")?.serverTime,
    ).toBe("2023-12-31T23:59:00.000Z");
    expect(rewindServerTime(cache, "2024-01-01T00:00:30.000Z")).toBe(cache);
    expect(rewindServerTime(undefined, "2024-01-01T00:00:30.000Z")).toBe(
      undefined,
    );
  });
});
