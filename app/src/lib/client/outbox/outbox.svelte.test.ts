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
import { overlayTasks } from "./overlay.ts";
import { retarget, type ResolvedId } from "./store.ts";
import { draftKeys } from "../ui/draft-keys.ts";
import {
  readKept,
  recoverMovedDrafts,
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
            for (const row of rows.values()) rows.set(row.seq, prepare(row));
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
});
