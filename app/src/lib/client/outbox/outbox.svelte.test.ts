import { applyTaskCreate } from "../tasks/task-cache.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SendTimeoutError,
  type Operation,
  type OperationDraft,
  type TaskSnapshot,
  type SendFailure,
  type StoredOperation,
} from "./operations.ts";
import {
  createOutbox,
  type OutboxDependencies,
  type SubmitResult,
} from "./outbox.svelte.ts";
import { overlayRecords, overlayTasks } from "./overlay.ts";
import { retarget, type ResolvedId } from "./store.ts";
import { draftKeys } from "../ui/draft-keys.ts";
import {
  moveDraft,
  readKept,
  recoverMovedDrafts,
  settleAdoptedDraft,
  setDraftUser,
  writeKept,
} from "../ui/drafts.svelte.ts";

const base = {
  text: "元",
  status: "active" as const,
  tags: [],
  kind: "normal" as const,
};
const create = (localId: number, text: string): OperationDraft => ({
  kind: "task.create",
  localId,
  input: { listId: 1, text },
});
const update = (
  target: number,
  text: string,
  from = base.text,
): OperationDraft => ({
  kind: "task.update",
  target,
  input: { listId: 1, text },
  base: { ...base, text: from },
});

class Rejection extends Error {
  constructor(readonly kind: SendFailure) {
    super(kind);
  }
}

type Outcome =
  | "ok"
  | "lostRequest"
  | "lostResponse"
  | "crashBefore"
  | "crashAfter"
  | SendFailure;

// pyfltr: allow-comment — 端末（保存先とロック）とサーバーを模した環境。画面の異常終了では、その画面の処理を以後進めない。
function createWorld() {
  const rows = new Map<number, StoredOperation>();
  const locks = new Map<string, symbol>();
  const resolvedIds: ResolvedId[] = [];
  const createdRecords: ResolvedId[] = [];
  const prepare = <T extends Operation>(operation: T) =>
    resolvedIds.reduce(retarget, operation) as T;
  const server = {
    texts: new Map<number, string>([[7, base.text]]),
    applied: new Map<string, number>(),
    order: [] as string[],
    late: [] as boolean[],
  };
  let nextSeq = 1;
  let nextId = 100;
  const outcomes: Outcome[] = [];

  function apply(operation: Operation, target: number): number {
    const done = server.applied.get(operation.requestId);
    if (done !== undefined) return done;
    if (operation.kind !== "task.create" && operation.kind !== "task.update")
      throw new Error("対象外の操作");
    const id = operation.kind === "task.create" ? nextId++ : target;
    if (!server.texts.has(id) && operation.kind === "task.update")
      throw new Rejection("rejected");
    server.applied.set(operation.requestId, id);
    server.texts.set(id, operation.input.text ?? "");
    server.order.push(operation.input.text ?? "");
    return id;
  }

  function openPage(
    userId = 1,
    overrides: Partial<OutboxDependencies> = {},
    failDirectCompletion = false,
  ) {
    const page = Symbol("page");
    let alive = true;
    const live = <T>(run: () => T): Promise<T> =>
      new Promise((resolve, reject) => {
        if (!alive) return;
        try {
          resolve(structuredClone(run()));
        } catch (error) {
          reject(error as Error);
        }
      });
    const crash = () => {
      alive = false;
      for (const [name, owner] of locks) if (owner === page) locks.delete(name);
      return new Promise<never>(() => undefined);
    };
    const hold = async <T>(name: string, run: () => Promise<T>) => {
      await Promise.resolve();
      if (!alive) return crash();
      locks.set(name, page);
      try {
        return await run();
      } finally {
        if (locks.get(name) === page) locks.delete(name);
      }
    };
    const outbox = createOutbox({
      store: {
        lookup: (id) =>
          live(() => resolvedIds.find(({ localId }) => localId === id)),
        createdRecords: () => live(() => createdRecords),
        add: (operation) =>
          live(() => {
            const row = { ...prepare(operation), seq: nextSeq++ };
            rows.set(row.seq, row);
            return row;
          }),
        list: (user) =>
          live(() =>
            [...rows.values()]
              .filter((row) => row.userId === user)
              .sort((a, b) => a.seq - b.seq),
          ),
        put: (operations) =>
          live(() =>
            operations.forEach((row) => rows.set(row.seq, prepare(row))),
          ),
        remove: (seqs) =>
          live(() => {
            seqs.forEach((seq) => rows.delete(seq));
          }),
        complete: (operation, resolved) =>
          live(() => {
            if (failDirectCompletion && operation.state === "sending")
              throw new Error("削除失敗");
            if (operation.seq !== undefined) rows.delete(operation.seq);
            if (!resolved) return;
            resolvedIds.push(resolved);
            if (operation.kind === "record.create")
              createdRecords.push(resolved);
            for (const row of rows.values())
              rows.set(row.seq, retarget(row, resolved));
          }),
      },
      locks: {
        hold,
        tryHold: async (name, run) => {
          if (!locks.has(name)) await hold(name, run);
        },
        isHeld: (name) => live(() => locks.has(name)),
      },
      isAvailable: () => true,
      send: async (operation, target, late) => {
        if (!alive) return new Promise<never>(() => undefined);
        server.late.push(late);
        const outcome = outcomes.shift() ?? "ok";
        switch (outcome) {
          case "ok":
            return apply(operation, target);
          case "lostRequest":
            throw new Rejection("retry");
          case "lostResponse":
            apply(operation, target);
            throw new Rejection("retry");
          case "crashBefore":
            return crash();
          case "crashAfter":
            apply(operation, target);
            return crash();
          default:
            throw new Rejection(outcome);
        }
      },
      classify: (error) =>
        error instanceof Rejection
          ? error.kind
          : error instanceof SendTimeoutError
            ? "retry"
            : "rejected",
      describeError: (error) => String(error),
      refresh: async () => true,
      ...overrides,
    });
    const stop = outbox.start(userId);
    return { outbox, stop, isAlive: () => alive };
  }
  return {
    rows,
    server,
    outcomes,
    openPage,
    lookup: async (id: number) =>
      resolvedIds.find((pair) => pair.localId === id),
  };
}

const settle = () => vi.advanceTimersByTimeAsync(300_000);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("送り直しの順序と重複", () => {
  const cases: Outcome[] = [
    "ok",
    "lostRequest",
    "lostResponse",
    "crashBefore",
    "crashAfter",
  ];

  it("要求・応答の消失と異常終了がどう並んでも、操作した順に1回ずつ反映する", async () => {
    const depth = 4;
    for (let code = 0; code < cases.length ** depth; code++) {
      const outcomes = Array.from(
        { length: depth },
        (_, i) => cases[Math.floor(code / cases.length ** i) % cases.length],
      );
      const world = createWorld();
      const first = world.openPage();
      await vi.advanceTimersByTimeAsync(0);
      world.outcomes.push("lostRequest", ...outcomes);
      const drafts = [
        create(-1, "追加"),
        update(-1, "追加の変更", "追加"),
        update(7, "別の変更"),
      ];
      const results: SubmitResult[] = [];
      for (const draft of drafts) {
        void first.outbox.submit(draft).then((result) => results.push(result));
        await vi.advanceTimersByTimeAsync(0);
      }
      let page = first;
      const stored = world.rows.size + world.server.applied.size;
      for (let i = 0; i <= depth; i++) {
        await settle();
        if (!page.isAlive()) page = world.openPage();
      }
      await settle();

      const label = outcomes.join(",");
      expect(stored, label).toBeGreaterThan(0);
      expect([...world.rows.values()], label).toEqual([]);
      expect(page.outbox.entries, label).toEqual([]);
      expect(world.server.order, label).toEqual(
        ["追加", "追加の変更", "別の変更"].slice(0, world.server.order.length),
      );
      expect(world.server.applied.size, label).toBe(world.server.order.length);
      if (results.length === drafts.length)
        expect(world.server.order, label).toHaveLength(drafts.length);
      page.stop();
      first.stop();
    }
  }, 60_000);
});

describe("送信の開始と停止", () => {
  it.each(["crashBefore", "lostRequest"] as const)(
    "直接追加の応答待ちに保存した編集と書きかけを確定IDへ引き継ぐ: %s",
    async (failure) => {
      const world = createWorld();
      const first = world.openPage();
      await vi.advanceTimersByTimeAsync(0);
      setDraftUser(1);
      try {
        writeKept(draftKeys.taskEdit(-1), { value: "書きかけ" });
        world.outcomes.push("ok", failure);
        const created = first.outbox.submit(create(-1, "追加"));
        void first.outbox.submit(update(-1, "編集", "追加"));
        await expect(created).resolves.toEqual({ id: 100, queued: false });
        await vi.advanceTimersByTimeAsync(0);
        const reopened = world.openPage();
        await recoverMovedDrafts(world.lookup);
        expect(readKept(draftKeys.taskEdit(100))).toMatchObject({
          value: "書きかけ",
        });
        await settle();
        expect(world.server.order).toEqual(["追加", "編集"]);
        expect(world.server.texts.get(100)).toBe("編集");
        expect(world.rows.size).toBe(0);
        reopened.stop();
      } finally {
        first.stop();
        localStorage.clear();
        setDraftUser(undefined);
      }
    },
  );

  it("添付付きタスクとカロリー記録の直接追加でも仮IDの対応を残す", async () => {
    const world = createWorld();
    const { outbox, stop } = world.openPage(1, {
      send: async (op) => (op.kind === "task.create" ? 100 : 200),
    });
    await outbox.submit({ ...create(-1, "添付"), directOnly: "attachments" });
    await outbox.submit({
      kind: "record.create",
      localId: -2,
      input: {
        consumedAt: "2026/08/01 12:00",
        itemId: 1,
        quantity: 1,
        tzOffsetMinutes: 540,
      },
      view: { itemName: "食品", itemKcal: 120 },
    });
    for (const [localId, id] of [
      [-1, 100],
      [-2, 200],
    ]) {
      expect(outbox.resolveId(localId)).toBe(id);
      expect(await world.lookup(localId)).toEqual({ localId, id });
    }
    stop();
  });

  it("共有の採番に失敗した追加は保存先が復旧しても別タブへ渡さない", async () => {
    const world = createWorld();
    const first = world.openPage();
    const other = world.openPage();
    world.outcomes.push("lostRequest");
    await expect(
      first.outbox.submit({ ...create(-1, "タブ内"), directOnly: true }),
    ).rejects.toThrow("retry");
    await settle();
    expect(world.rows.size).toBe(0);
    expect(world.server.order).toEqual([]);
    first.stop();
    other.stop();
  });

  it.each(["crashBefore", "crashAfter"] as const)(
    "待機中の別タブが送信元の終了後に1件だけ反映する: %s",
    async (outcome) => {
      const world = createWorld();
      const sender = world.openPage();
      const other = world.openPage();
      await vi.advanceTimersByTimeAsync(0);
      world.outcomes.push(outcome);
      void sender.outbox.submit(create(-1, "追加"));
      await vi.advanceTimersByTimeAsync(0);
      expect(sender.isAlive()).toBe(false);
      expect(world.rows.size).toBe(1);
      await settle();
      expect(world.server.order).toEqual(["追加"]);
      expect(world.rows.size).toBe(0);
      other.stop();
    },
  );

  it("直接送信の成功後に削除できなかった操作を同じ要求IDで回収する", async () => {
    const world = createWorld();
    const first = world.openPage(1, {}, true);
    const sending = first.outbox.submit(create(-1, "追加"));
    await vi.advanceTimersByTimeAsync(0);
    await sending;
    expect(world.rows.size).toBe(1);
    await settle();
    expect(world.rows.size).toBe(0);
    expect(world.server.order).toEqual(["追加"]);
    first.stop();
  });

  it("通信できる時は直接送り、取り直しが終わると操作を残さない", async () => {
    const { rows, server, openPage } = createWorld();
    const { outbox } = openPage();
    await expect(outbox.submit(create(-1, "追加"))).resolves.toEqual({
      queued: false,
      id: 100,
    });
    expect(rows.size).toBe(0);
    expect(server.late).toEqual([false]);
    await vi.advanceTimersByTimeAsync(0);
    expect(outbox.entries).toEqual([]);
  });

  it("直接送信の追加・更新（directOnly含む）は送信中から一覧に重ね、応答・取り直し・失敗のどの並びでも行が消えず二重に出ず失敗だけ元に戻る", async () => {
    const makeTask = (id: number, title: string) => ({
      _key: id,
      id,
      listId: 1,
      title,
      notes: "",
      status: "active" as const,
      kind: "normal" as const,
      tags: [],
      sortOrder: 0,
      updated: "2026-01-01T00:00:00.000Z",
      attachments: [],
    });

    for (const directOnly of [false, true] as const) {
      let cache = [makeTask(1, "既存")];
      let sendGate = Promise.withResolvers<number>();
      let refreshGate = Promise.withResolvers<boolean>();
      const { openPage } = createWorld();
      const { outbox, stop } = openPage(1, {
        send: () => sendGate.promise,
        refresh: () => refreshGate.promise,
      });

      const shown = () =>
        overlayTasks(cache, outbox.entries, outbox.createdTasks);

      const creating = outbox.submit({
        kind: "task.create",
        localId: -1,
        afterId: 1,
        input: { listId: 1, text: "新規" },
        ...(directOnly ? { directOnly: true as const } : {}),
      });
      expect(shown().rows.map((t) => [t.id, t.title])).toEqual([
        [1, "既存"],
        [-1, "新規"],
      ]);
      expect(shown().unsentIds.size).toBe(0);

      cache = [makeTask(1, "既存"), makeTask(100, "新規")];
      expect(shown().rows.map((t) => [t.id, t.title])).toEqual([
        [1, "既存"],
        [-1, "新規"],
      ]);

      sendGate.resolve(100);
      await expect(creating).resolves.toEqual({ queued: false, id: 100 });
      expect(shown().rows.map((t) => [t.id, t.title])).toEqual([
        [1, "既存"],
        [100, "新規"],
      ]);

      refreshGate.resolve(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(outbox.entries).toEqual([]);
      expect(shown().rows.map((t) => [t.id, t.title])).toEqual([
        [1, "既存"],
        [100, "新規"],
      ]);

      sendGate = Promise.withResolvers<number>();
      refreshGate = Promise.withResolvers<boolean>();
      const failing = outbox.submit({
        ...update(1, "失敗する変更", "既存"),
        ...(directOnly ? { directOnly: true as const } : {}),
      });
      expect(shown().rows.map((t) => [t.id, t.title])).toEqual([
        [1, "失敗する変更"],
        [100, "新規"],
      ]);
      sendGate.reject(new Rejection("rejected"));
      await expect(failing).rejects.toThrow("rejected");
      expect(outbox.entries).toEqual([]);
      expect(shown().rows.map((t) => [t.id, t.title])).toEqual([
        [1, "既存"],
        [100, "新規"],
      ]);

      stop();
    }
  });

  it("応答が無いまま時間が過ぎたら未送信として受け付け、後から送り直す", async () => {
    const { server, openPage } = createWorld();
    let hang = true;
    const { outbox } = openPage(1, {
      send: () => (hang ? new Promise(() => undefined) : Promise.resolve(100)),
    });
    const result = outbox.submit(create(-1, "追加"));
    await vi.advanceTimersByTimeAsync(11_000);
    await expect(result).resolves.toEqual({ queued: true, id: -1 });
    expect(outbox.entries).toHaveLength(1);
    hang = false;
    await settle();
    expect(outbox.entries).toEqual([]);
    expect(outbox.resolveId(-1)).toBe(100);
    expect(server.order).toEqual([]);
  });

  it("同じ対象への先の操作が応答待ちの間は後の操作を送らず、最後の操作の値を残す", async () => {
    const world = createWorld();
    const sent: string[] = [];
    const { outbox } = world.openPage(1, {
      send: async (operation) => {
        if (operation.kind !== "task.update") throw new Error("対象外の操作");
        if (sent.length === 0) {
          sent.push("無応答");
          return new Promise<never>(() => undefined);
        }
        sent.push(operation.input.text ?? "");
        return operation.target;
      },
    });
    void outbox.submit(update(7, "先"));
    void outbox.submit(update(7, "後", "先"));
    await expect(outbox.submit(update(8, "別の対象"))).resolves.toMatchObject({
      queued: false,
    });
    await settle();
    expect(sent).toEqual(["無応答", "別の対象", "先", "後"]);
    expect(world.rows.size).toBe(0);
  });

  it("本文を保存する前後で状態変更が失敗しても次の変更は元の状態と比べる", async () => {
    for (const persist of [true, false]) {
      const seen: string[] = [];
      const { outbox } = createWorld().openPage(1, {
        isAvailable: () => persist,
        send: async (operation, target) => {
          if (operation.kind === "task.update" && operation.input.status) {
            seen.push(operation.base.status);
            if (seen.length < 3) throw new Rejection("server");
          }
          return target;
        },
      });
      const toggle = (
        from: TaskSnapshot["status"],
        status: "completed" | "active" | "running",
      ) =>
        outbox.submit({
          kind: "task.update",
          target: 7,
          input: { listId: 1, status },
          base: { ...base, status: from },
        });
      const results = await Promise.allSettled([
        toggle("archived", "completed"),
        update(7, "変更"),
        toggle("completed", "active"),
        toggle("active", "running"),
      ]);
      expect(results.map((result) => result.status)).toEqual([
        "rejected",
        "fulfilled",
        "rejected",
        "fulfilled",
      ]);
      expect(seen).toEqual(["archived", "archived", "archived"]);
    }
  });

  it("別の利用者の操作は見せず、送らない", async () => {
    const world = createWorld();
    const first = world.openPage(1);
    world.outcomes.push("lostRequest", "lostRequest");
    await first.outbox.submit(create(-1, "前の利用者"));
    first.stop();
    expect(first.outbox.entries).toEqual([]);
    await settle();
    const second = world.openPage(2);
    await settle();
    expect(second.outbox.entries).toEqual([]);
    expect(world.server.order).toEqual([]);
    second.stop();
    world.openPage(1);
    await settle();
    expect(world.server.order).toEqual(["前の利用者"]);
  });

  it("別タブで送った複数の追加は仮の行を外してからキーを付け替える", async () => {
    const world = createWorld();
    const counts: number[] = [];
    const first = world.openPage(1, {
      onResolved: () => counts.push(first.outbox.entries.length),
    });
    await vi.advanceTimersByTimeAsync(0);
    world.outcomes.push("lostRequest", "lostRequest", "lostRequest");
    await first.outbox.submit(create(-1, "先"));
    await first.outbox.submit(create(-2, "後"));
    await vi.advanceTimersByTimeAsync(0);
    expect(first.outbox.entries).toHaveLength(2);
    world.outcomes.length = 0;
    const other = world.openPage();
    await vi.advanceTimersByTimeAsync(0);
    await first.outbox.reload();
    expect(counts).toEqual([0, 0]);
    first.stop();
    other.stop();
  });

  it("別タブで再送した更新の取り直しが失敗しても、自動で取り直す", async () => {
    const world = createWorld();
    const refresh = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    const first = world.openPage(1, { refresh });
    await vi.advanceTimersByTimeAsync(0);
    world.outcomes.push("lostResponse", "lostRequest");
    await first.outbox.submit(update(7, "更新"));
    await vi.advanceTimersByTimeAsync(0);
    expect(first.outbox.entries).toHaveLength(1);
    const other = world.openPage();
    await vi.advanceTimersByTimeAsync(0);
    expect(world.rows.size).toBe(0);
    await first.outbox.reload();
    await settle();
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(first.outbox.entries).toEqual([]);
    expect(world.server.order).toEqual(["更新"]);
    first.stop();
    other.stop();
  });

  it("一覧を取り直せるまで、送信済みの操作を表示に残す", async () => {
    let fresh = false;
    const { outcomes, openPage } = createWorld();
    const { outbox } = openPage(1, { refresh: async () => fresh });
    outcomes.push("lostRequest");
    await outbox.submit(create(-1, "追加"));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(outbox.entries).toMatchObject([{ sentId: 100 }]);
    fresh = true;
    await settle();
    expect(outbox.entries).toEqual([]);
  });

  it("タスクと記録の取り直し待ちが混在しても、表示中の種類だけを取り直し完了で外す", async () => {
    let taskFresh = true;
    let recordFresh = false;
    let failFirstRecord = true;
    const { openPage } = createWorld();
    const { outbox, stop } = openPage(1, {
      send: async (operation, target) => {
        if (operation.kind === "record.create") {
          if (failFirstRecord) {
            failFirstRecord = false;
            throw new Rejection("retry");
          }
          return 200;
        }
        return target > 0 ? target : 100;
      },
      refresh: async (operations) =>
        operations.every(({ kind }) =>
          kind.startsWith("task.") ? taskFresh : recordFresh,
        ),
    });
    await outbox.submit({
      kind: "record.create",
      localId: -1,
      input: {
        consumedAt: "2026/08/01 12:00",
        itemId: 1,
        quantity: 1,
        tzOffsetMinutes: 540,
      },
      view: { itemName: "食品", itemKcal: 120 },
    });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(outbox.entries).toHaveLength(1);
    expect(outbox.entries[0].operation.kind).toBe("record.create");

    await outbox.submit(update(7, "タスク更新"));
    await vi.advanceTimersByTimeAsync(0);
    expect(outbox.entries.map(({ operation }) => operation.kind)).toEqual([
      "record.create",
    ]);

    taskFresh = false;
    recordFresh = true;
    await outbox.submit(update(7, "次のタスク更新"));
    await vi.advanceTimersByTimeAsync(0);
    expect(outbox.entries.map(({ operation }) => operation.kind)).toEqual([
      "task.update",
    ]);
    stop();
  });
});

describe("送れなかった操作", () => {
  it("送信中の操作を読んだ別タブは、ロックの確認前に衝突して破棄された操作を送り直さない", async () => {
    const world = createWorld();
    const reply = Promise.withResolvers<number>();
    const first = world.openPage(1, { send: () => reply.promise });
    const sending = first.outbox.submit(update(7, "破棄する変更"));
    await vi.advanceTimersByTimeAsync(0);
    const checked = Promise.withResolvers<boolean>();
    const isHeld = vi.fn(() => checked.promise);
    world.openPage(1, {
      locks: {
        hold: (_name, run) => run(),
        tryHold: (_name, run) => run(),
        isHeld,
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(isHeld).toHaveBeenCalledOnce();
    reply.reject(new Rejection("conflict"));
    await sending;
    await first.outbox.discard(first.outbox.failures[0].operation);
    checked.resolve(false);
    await settle();
    expect(world.server.order).toEqual([]);
    expect(world.rows.size).toBe(0);
  });

  it("すぐに拒否された操作は端末に残さず、呼び出し元へエラーを返す", async () => {
    const { rows, outcomes, openPage } = createWorld();
    const { outbox } = openPage();
    outcomes.push("server");
    await expect(outbox.submit(create(-1, "追加"))).rejects.toThrow("server");
    expect(rows.size).toBe(0);
  });

  it("衝突した操作は内容を残して後続を送り、上書きを選ぶと送る", async () => {
    const world = createWorld();
    const { outbox } = world.openPage();
    world.outcomes.push("lostRequest", "conflict");
    await outbox.submit(update(7, "自分の変更"));
    await outbox.submit(create(-1, "後続"));
    await settle();
    expect(world.server.order).toEqual(["後続"]);
    expect(outbox.failures).toMatchObject([
      {
        operation: {
          input: { text: "自分の変更" },
          failure: { conflict: true },
        },
        dependents: [],
      },
    ]);
    await outbox.retry(outbox.failures[0].operation, true);
    expect([...world.rows.values()]).toMatchObject([{ overwrite: true }]);
    await settle();
    expect(world.server.texts.get(7)).toBe("自分の変更");
    expect(outbox.failures).toEqual([]);
  });

  it("追加が拒否されたら、その後の変更と1件にまとめて残し、送り直しと破棄も一緒に行う", async () => {
    for (const action of ["retry", "discard"] as const) {
      const world = createWorld();
      const { outbox, stop } = world.openPage();
      world.outcomes.push("lostRequest", "rejected");
      await outbox.submit(create(-1, "追加"));
      await outbox.submit(update(-1, "追加の変更", "追加"));
      await settle();
      expect(outbox.failures).toHaveLength(1);
      expect(outbox.failures[0].dependents).toHaveLength(1);
      await outbox[action](outbox.failures[0].operation);
      await settle();
      expect(outbox.failures).toEqual([]);
      expect(world.rows.size).toBe(0);
      expect(world.server.order).toEqual(
        action === "retry" ? ["追加", "追加の変更"] : [],
      );
      stop();
    }
  });

  it("サーバーの内部エラーは5回まで送り直し、それでも失敗したら画面に示し、開いている全タブの一覧を取り直す", async () => {
    const world = createWorld();
    const refreshed: (string | undefined)[][] = [];
    const tabs: { reload: () => Promise<void> }[] = [];
    const openTab = () => {
      const { outbox } = world.openPage(1, {
        refresh: async (operations) => {
          refreshed.push(
            operations.map(({ input }) =>
              "text" in input ? input.text : undefined,
            ),
          );
          return true;
        },
        announce: () => tabs.forEach((tab) => void tab.reload()),
      });
      tabs.push(outbox);
      return outbox;
    };
    const outbox = openTab();
    openTab();
    world.outcomes.push("lostRequest", ...Array<Outcome>(5).fill("server"));
    await outbox.submit(update(7, "変更"));
    await settle();
    expect(refreshed).toEqual([["変更"], ["変更"]]);
    expect(world.outcomes).toEqual([]);
    expect(outbox.failures).toMatchObject([
      { operation: { failure: { conflict: false } } },
    ]);
  });

  it("応答の前に閉じた画面の操作を引き継いだ時だけ、書きかけを渡して通知する", async () => {
    const world = createWorld();
    const onAdopted = vi.fn();
    const first = world.openPage(1, { onAdopted });
    await vi.advanceTimersByTimeAsync(0);
    const draft = { key: "task-add:1", value: "{}" };
    await first.outbox.submit({ ...create(-1, "一度目"), draft });
    expect(onAdopted).not.toHaveBeenCalled();
    world.outcomes.push("crashBefore");
    void first.outbox.submit({ ...create(-2, "二度目"), draft });
    await vi.advanceTimersByTimeAsync(0);

    world.openPage(1, { onAdopted });
    await settle();
    expect(onAdopted).toHaveBeenCalledOnce();
    expect(onAdopted).toHaveBeenCalledWith(expect.objectContaining({ draft }));
    expect(world.server.order).toEqual(["一度目", "二度目"]);
  });

  it("別タブで追加を送り、後続の変更を破棄した時は、捨てた変更を重ねない", async () => {
    const world = createWorld();
    const first = world.openPage(1, {
      send: async () => {
        throw new Rejection("retry");
      },
      refresh: async () => false,
    });
    await vi.advanceTimersByTimeAsync(0);
    await first.outbox.submit(create(-1, "追加"));
    await first.outbox.submit(update(-1, "変更", "追加"));
    await vi.advanceTimersByTimeAsync(0);
    const notices: (string | undefined)[] = [];
    const other = world.openPage(1, {
      announce: (sent) => void notices.push(sent),
    });
    world.outcomes.push("ok", "conflict");
    await vi.advanceTimersByTimeAsync(0);
    await other.outbox.discard(other.outbox.failures[0].operation);
    for (const sent of notices) void first.outbox.reload(sent);
    await vi.advanceTimersByTimeAsync(0);
    expect(world.rows.size).toBe(0);
    expect(
      overlayTasks([], first.outbox.entries, first.outbox.createdTasks).rows,
    ).toMatchObject([{ id: 100, title: "追加" }]);
    first.stop();
    other.stop();
  });
});
describe("有界網羅: 未送信キュー", () => {
  it("編集、移動、完了切替と一覧取得が応答の前後で重なる", async () => {
    let count = 0;
    for (const early of [true, false])
      for (const before of [true, false])
        for (const change of [
          { text: "編集" },
          { moveTo: 2 },
          { status: "completed" as const },
        ]) {
          const world = createWorld();
          const ack = Promise.withResolvers<number>();
          const updateAck = Promise.withResolvers<number>();
          const refresh = Promise.withResolvers<boolean>();
          const sent: number[] = [];
          const { outbox, stop } = world.openPage(1, {
            send: async (operation, target) => {
              if (operation.kind === "task.create") {
                if (operation.state === "sending") throw new Rejection("retry");
                return ack.promise;
              }
              sent.push(target);
              return updateAck.promise;
            },
            refresh: () => refresh.promise,
          });
          const cache = applyTaskCreate([], { listId: 1, text: "追加" }, 100);
          const shown = (loaded: boolean) =>
            overlayTasks(
              loaded ? cache : [],
              outbox.entries,
              outbox.createdTasks,
            ).rows;
          const edit = () =>
            outbox.submit({
              kind: "task.update",
              target: -1,
              input: { listId: 1, ...change },
              base: { ...base, text: "追加" },
            });
          expect(
            await outbox.submit({
              kind: "task.create",
              localId: -1,
              input: { listId: 1, text: "追加" },
              afterId: 1,
            }),
          ).toMatchObject({ queued: true });
          await vi.advanceTimersByTimeAsync(0);
          if (before) await edit();
          expect(shown(early)).toMatchObject([{ id: -1, _key: -1 }]);
          ack.resolve(100);
          await vi.advanceTimersByTimeAsync(0);
          expect(outbox.resolveId(-1)).toBe(100);
          const editing = before ? undefined : edit();
          await vi.advanceTimersByTimeAsync(0);
          expect(shown(true)).toMatchObject([
            {
              id: 100,
              _key: -1,
              title: change.text ?? "追加",
              listId: change.moveTo ?? 1,
              status: change.status ?? "active",
            },
          ]);
          expect(sent).toEqual([100]);
          updateAck.resolve(100);
          refresh.resolve(true);
          await editing;
          await settle();
          expect(outbox.entries).toEqual([]);
          expect(world.rows.size).toBe(0);
          expect(shown(true)).toMatchObject([{ id: 100, _key: -1 }]);
          stop();
          count++;
        }
    expect(count).toBe(12);
    console.info("一覧2 × 変更時点2 × 操作3 =", count);
  });

  it("連続失敗の間に本文を保存しても、完了切替の比較元を復元する", async () => {
    let count = 0;
    for (const persist of [true, false])
      for (const position of [0, 1, 2])
        for (const failures of [1, 2]) {
          const seen: string[] = [];
          const { outbox, stop } = createWorld().openPage(1, {
            isAvailable: () => persist,
            send: async (op, target) => {
              if (op.kind === "task.update" && op.input.status) {
                seen.push(op.base.status);
                if (seen.length <= failures) throw new Rejection("server");
              }
              return target;
            },
          });
          const states = [
            "archived",
            "completed",
            "active",
            "running",
          ] as const;
          const operations: OperationDraft[] = states
            .slice(1)
            .map((status, i) => ({
              kind: "task.update",
              target: 7,
              input: { listId: 1, status },
              base: { ...base, status: states[i] },
            }));
          operations.splice(position, 0, update(7, "編集"));
          const results = await Promise.allSettled(
            operations.map((op) => outbox.submit(op)),
          );
          expect(
            results.filter((result) => result.status === "rejected"),
          ).toHaveLength(failures);
          expect(seen).toEqual([
            "archived",
            "archived",
            failures === 2 ? "archived" : "active",
          ]);
          await settle();
          expect(outbox.entries).toEqual([]);
          stop();
          count++;
        }
    expect(count).toBe(12);
    console.info("比較元: 永続化2 × 本文の順序3 × 失敗数2 =", count);
  });

  it("別タブの追加確定と一覧取得をまたいで行と追記を保つ", async () => {
    let count = 0;
    for (const kind of ["task.create", "record.create"] as const)
      for (const [loaded, eachNotified] of [
        [true, true],
        [true, false],
        [false, true],
        [false, false],
      ])
        for (const append of [true, false]) {
          const world = createWorld();
          const refresh = Promise.withResolvers<boolean>();
          const key =
            kind === "task.create" ? draftKeys.taskEdit : draftKeys.recordEdit;
          const first = world.openPage(1, {
            send: async () => {
              throw new Rejection("retry");
            },
            refresh: () => refresh.promise,
            onResolved: (_, pair) => moveDraft(key(pair.localId), key(pair.id)),
          });
          setDraftUser(1);
          await vi.advanceTimersByTimeAsync(0);
          const record = {
            id: 100,
            itemId: 2,
            itemName: "米",
            itemKcal: 200,
            quantity: 1,
            totalKcal: 200,
            temporary: false,
            consumedAt: "2026-01-09T03:00:00.000Z",
          };
          await first.outbox.submit(
            kind === "task.create"
              ? create(-1, "追加")
              : {
                  kind,
                  localId: -1,
                  afterId: 0,
                  input: {
                    itemId: 2,
                    quantity: 1,
                    consumedAt: "2026/01/09 12:00",
                    tzOffsetMinutes: 540,
                  },
                  view: { itemName: "米", itemKcal: 200 },
                },
          );
          await vi.advanceTimersByTimeAsync(0);
          await first.outbox.submit(
            kind === "task.create"
              ? update(-1, "変更", "追加")
              : {
                  kind: "record.update",
                  target: -1,
                  input: {
                    itemId: 2,
                    consumedAt: "2026/01/09 12:00",
                    tzOffsetMinutes: 540,
                    quantity: 2,
                  },
                  base: {
                    itemId: 2,
                    temporaryName: null,
                    quantity: 1,
                    consumedAt: record.consumedAt,
                  },
                  view: { itemName: "米", itemKcal: 200 },
                },
          );
          await vi.advanceTimersByTimeAsync(0);
          writeKept(key(-1), { value: "編集" });
          const send = vi.fn(async () => 100);
          const notices: (string | undefined)[] = [];
          const other = world.openPage(1, {
            send,
            announce: (sent) => {
              if (eachNotified) void first.outbox.reload(sent);
              else notices.push(sent);
            },
          });
          await vi.advanceTimersByTimeAsync(0);
          for (const sent of notices) void first.outbox.reload(sent);
          await vi.advanceTimersByTimeAsync(0);
          if (append) writeKept(key(-1), { value: "追記" });
          expect(readKept(key(100))).toMatchObject({
            value: append ? "追記" : "編集",
          });
          const shown = (ready: boolean) =>
            kind === "task.create"
              ? overlayTasks(
                  ready
                    ? applyTaskCreate([], { listId: 1, text: "追加" }, 100)
                    : [],
                  first.outbox.entries,
                  first.outbox.createdTasks,
                ).rows
              : overlayRecords(
                  ready ? [record] : [],
                  first.outbox.entries,
                  {
                    offset: 0,
                    tzOffsetMinutes: 540,
                    now: new Date(record.consumedAt),
                  },
                  first.outbox.createdRecords,
                ).rows;
          expect(shown(loaded)).toMatchObject([
            {
              id: 100,
              _key: -1,
              ...(kind === "task.create" ? { title: "変更" } : { quantity: 2 }),
            },
          ]);
          refresh.resolve(true);
          await settle();
          expect(shown(true)).toMatchObject([{ id: 100, _key: -1 }]);
          expect(send).toHaveBeenCalledTimes(2);
          expect(first.outbox.entries).toEqual([]);
          first.stop();
          other.stop();
          setDraftUser(undefined);
          localStorage.clear();
          count++;
        }
    expect(count).toBe(16);
    console.info("別タブ: 種類2 × 一覧2 × 通知の届き方2 × 追記2 =", count);
  });

  it("同じ内容の記録を続けて追加し、片方だけ未送信のまま開き直しても2件表示する", async () => {
    const add = (localId: number): OperationDraft => ({
      kind: "record.create",
      localId,
      afterId: 0,
      input: {
        itemId: 2,
        quantity: 1,
        consumedAt: "2026/01/09 12:00",
        tzOffsetMinutes: 540,
      },
      view: { itemName: "米", itemKcal: 200 },
    });
    let count = 0;
    // pyfltr: allow-comment — 確定した方の番号と、もう片方を保存した時点。
    for (const [saved, timing] of [
      [-1, "確定後"],
      [-1, "確定前"],
      [-2, "確定前"],
    ] as const) {
      const world = createWorld();
      const acks = new Map(
        [-1, -2].map((id) => [id, Promise.withResolvers<number>()]),
      );
      const first = world.openPage(1, {
        send: async (op, _target, late) => {
          if (late) throw new Rejection("retry");
          return acks.get((op as { localId: number }).localId)!.promise;
        },
      });
      await vi.advanceTimersByTimeAsync(0);
      const lost = saved === -1 ? -2 : -1;
      const submitted = [first.outbox.submit(add(-1))];
      if (timing === "確定後") {
        acks.get(saved)!.resolve(100);
        await vi.advanceTimersByTimeAsync(0);
      }
      submitted.push(first.outbox.submit(add(-2)));
      acks.get(saved)!.resolve(100);
      await vi.advanceTimersByTimeAsync(0);
      acks.get(lost)!.reject(new Rejection("retry"));
      await Promise.all(submitted);
      first.stop();
      const page = world.openPage(1, {
        send: async () => {
          throw new Rejection("retry");
        },
      });
      await vi.advanceTimersByTimeAsync(0);
      const consumedAt = "2026-01-09T03:00:00.000Z";
      const shown = overlayRecords(
        [
          {
            id: 100,
            itemId: 2,
            itemName: "米",
            itemKcal: 200,
            quantity: 1,
            totalKcal: 200,
            temporary: false,
            consumedAt,
          },
        ],
        page.outbox.entries,
        { offset: 0, tzOffsetMinutes: 540, now: new Date(consumedAt) },
        page.outbox.createdRecords,
      );
      expect(
        shown.rows.map(({ id }) => id),
        `${saved} ${timing}`,
      ).toEqual([100, lost]);
      page.stop();
      count++;
    }
    expect(count).toBe(3);
    console.info("続けて追加した記録: 確定の順と保存の時点 =", count);
  });
  it("閉じたタブの操作を引き継ぎ、再送と衝突が重なっても新しい入力を残す", async () => {
    let count = 0;
    for (const crash of ["crashBefore", "crashAfter"] as const)
      for (const write of ["なし", "同じ本文", "別の本文"])
        for (const conflict of crash === "crashBefore"
          ? [false, true]
          : [false]) {
          const world = createWorld();
          const first = world.openPage();
          setDraftUser(1);
          await vi.advanceTimersByTimeAsync(0);
          const key = draftKeys.taskEdit(7);
          const value = { text: "編集" };
          const draft = { key, value: JSON.stringify(value), revision: "先" };
          writeKept(key, { value, revision: "先", base: { text: "元" } });
          world.outcomes.push(crash);
          void first.outbox.submit({ ...update(7, "編集"), draft });
          await vi.advanceTimersByTimeAsync(0);
          expect(first.isAlive()).toBe(false);
          const next = { text: write === "別の本文" ? "追記" : "編集" };
          if (write !== "なし")
            writeKept(key, { value: next, revision: "後", base: value });
          if (conflict) world.outcomes.push("conflict");
          const onAdopted = vi.fn((op: Operation) => {
            if (op.draft) settleAdoptedDraft(op.draft);
          });
          const other = world.openPage(1, { onAdopted });
          await settle();
          expect(onAdopted).toHaveBeenCalledOnce();
          if (conflict) {
            const failed = other.outbox.failures[0].operation;
            expect(failed).toMatchObject({
              input: { text: "編集" },
              failure: { conflict: true },
            });
            await other.outbox.retry(failed, true);
            await settle();
          }
          expect(world.server.order).toEqual(["編集"]);
          expect(world.rows.size).toBe(0);
          if (write === "なし") expect(readKept(key)).toBeUndefined();
          else
            expect(readKept(key)).toMatchObject({
              value: next,
              revision: "後",
            });
          other.stop();
          first.stop();
          localStorage.clear();
          setDraftUser(undefined);
          count++;
        }
    expect(count).toBe(9);
    console.info(
      "書き直し3 × (送信前の終了で衝突の有無2 + 送信後の終了1) =",
      count,
    );
  });

  it("衝突後の再送、破棄と別タブへの引き継ぎ", async () => {
    let count = 0;
    for (const handoff of ["なし", "衝突前", "衝突後"])
      for (const action of ["retry", "discard"] as const)
        for (const lost of action === "retry" ? [false, true] : [false]) {
          const world = createWorld();
          let page = world.openPage();
          world.outcomes.push("lostRequest", "conflict");
          await page.outbox.submit(update(7, "編集"));
          if (handoff === "衝突前") {
            page.stop();
            page = world.openPage();
          }
          await settle();
          expect(page.outbox.failures).toHaveLength(1);
          if (handoff === "衝突後") {
            page.stop();
            page = world.openPage();
            await settle();
          }
          const failed = page.outbox.failures[0].operation;
          expect(failed).toMatchObject({
            input: { text: "編集" },
            failure: { conflict: true },
          });
          expect(world.server.texts.get(7)).toBe("元");
          if (lost) world.outcomes.push("lostResponse");
          if (action === "retry") await page.outbox.retry(failed, true);
          else await page.outbox.discard(failed);
          await settle();
          expect(world.server.order).toEqual(
            action === "retry" ? ["編集"] : [],
          );
          expect(world.outcomes).toEqual([]);
          expect(world.rows.size).toBe(0);
          expect(page.outbox.entries).toEqual([]);
          page.stop();
          count++;
        }
    expect(count).toBe(9);
    console.info("引き継ぎ3 × (破棄1 + 再送の応答2) =", count);
  });
});
