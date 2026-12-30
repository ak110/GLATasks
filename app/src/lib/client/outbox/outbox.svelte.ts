import { SvelteDate, SvelteMap, SvelteSet } from "svelte/reactivity";
import {
  SendTimeoutError,
  type Operation,
  type TaskSnapshot,
  type SubmittedOperation,
  type SendFailure,
  type StoredOperation,
} from "./operations.ts";
import type { OutboxLocks, OutboxStore, ResolvedId } from "./store.ts";

// pyfltr: allow-comment — 画面へ重ねる操作。`sentId`があれば送信済みで、一覧の取り直しを待っている。
export type OutboxEntry = { operation: Operation; sentId?: number };
export type SubmitResult = { queued: boolean; id: number; conflict?: true };
type StatusRollback = { optimistic: string; before: TaskSnapshot["status"] };

export interface OutboxDependencies {
  store: OutboxStore;
  locks: OutboxLocks;
  isAvailable: () => boolean;
  send: (
    operation: Operation,
    target: number,
    late: boolean,
  ) => Promise<number>;
  classify: (error: unknown) => SendFailure;
  describeError: (error: unknown) => string;
  // pyfltr: allow-comment — 送った操作の一覧を取り直し、最新の値を得られたかを返す。
  refresh: (operations: readonly Operation[]) => Promise<boolean>;
  onQueued?: () => void;
  // pyfltr: allow-comment — 応答の前に閉じた画面の操作を、未送信として引き継いだことを伝える。
  onAdopted?: (operation: Operation) => void;
  // pyfltr: allow-comment — 仮のIDが実際のIDに替わったことを伝える。
  onResolved?: (operation: Operation, resolved: ResolvedId) => void;
  // pyfltr: allow-comment — 保存した操作が変わったことを他のタブへ伝える。送信が済んだ操作は`requestId`も渡し、破棄と区別させる。
  announce?: (sentRequestId?: string) => void;
}

const DIRECT_TIMEOUT_MS = 10_000;
const LATE_TIMEOUT_MS = 60_000;
const MIN_BYTES_PER_MS = 20;
const RETRY_BASE_MS = 2_000;
const RETRY_MAX_MS = 30_000;
const MAX_SERVER_FAILURES = 5;
const DRAIN_LOCK = "glatasks-outbox";

function operationLock(operation: Operation): string {
  return `${DRAIN_LOCK}:${operation.requestId}`;
}

function withTimeout<T>(
  operation: Operation,
  baseMs: number,
  promise: Promise<T>,
): Promise<T> {
  const limit =
    baseMs + JSON.stringify(operation.input).length / MIN_BYTES_PER_MS;
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new SendTimeoutError()), limit);
    }),
  ]).finally(() => clearTimeout(timer));
}

// pyfltr: allow-comment — 端末に操作を保存し、順に1件ずつ送る
// pyfltr: allow-comment — 操作は送る前に保存し、成功か確定した拒否で消す。
// pyfltr: allow-comment — 送信元のタブが閉じて操作のロックが外れたら、別のタブが未送信として送り直す。
// pyfltr: allow-comment — サーバーは`requestId`で送り直しを見分ける。
export function createOutbox(dependencies: OutboxDependencies) {
  const { store, locks } = dependencies;
  let stored = $state.raw<StoredOperation[]>([]);
  let volatile = $state.raw<StoredOperation[]>([]);
  let settling = $state.raw<OutboxEntry[]>([]);
  let sending = $state.raw<Operation[]>([]);
  const entries = $derived.by<OutboxEntry[]>(() => {
    const seen = new SvelteSet<string>();
    const list: OutboxEntry[] = [];
    for (const entry of settling) {
      // pyfltr: allow-comment — 別タブで送信が済んだと分からない操作は破棄された可能性もあるため、一覧の取り直しだけを行う。
      if (entry.sentId === undefined) continue;
      seen.add(entry.operation.requestId);
      list.push(entry);
    }
    for (const operation of stored) {
      if (seen.has(operation.requestId)) continue;
      seen.add(operation.requestId);
      list.push({ operation });
    }
    for (const operation of sending) {
      if (seen.has(operation.requestId)) continue;
      seen.add(operation.requestId);
      list.push({ operation });
    }
    return list;
  });

  let currentUser: number | undefined;
  let directSends = 0;
  let draining = false;
  let drainAgain = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = RETRY_BASE_MS;
  const resolvedIds = new SvelteMap<number, number>();
  const createdRecords = new SvelteMap<number, number>();
  const createdTasks = new SvelteMap<number, number>();
  const sentElsewhere = new SvelteSet<string>();
  const directByTarget = new SvelteMap<
    string,
    Promise<StatusRollback | undefined>
  >();

  const resolveId = (id: number) => resolvedIds.get(id) ?? id;
  const targetOf = (operation: Operation) =>
    "target" in operation ? operation.target : operation.localId;

  function resolveCreation(operation: Operation, pair: ResolvedId): void {
    if (currentUser !== operation.userId || resolvedIds.has(pair.localId))
      return;
    resolvedIds.set(pair.localId, pair.id);
    if (operation.kind === "task.create")
      createdTasks.set(pair.id, pair.localId);
    if (operation.kind === "record.create")
      createdRecords.set(pair.id, pair.localId);
    dependencies.onResolved?.(operation, pair);
  }

  function resolveSent(operation: Operation, id: number) {
    if (!("localId" in operation)) return;
    const pair = { localId: operation.localId, id };
    resolveCreation(operation, pair);
    return pair;
  }

  let reloading = Promise.resolve();
  function reload(sentRequestId?: string): Promise<void> {
    if (sentRequestId) sentElsewhere.add(sentRequestId);
    reloading = reloading.then(readStored, readStored);
    return reloading;
  }

  async function readStored(): Promise<void> {
    const userId = currentUser;
    if (userId === undefined) return;
    const created = await store.createdRecords();
    const operations = await store.list(userId);
    if (currentUser !== userId) return;
    // pyfltr: allow-comment — 別のタブで送信が済んだ追加も、仮の行を外す前に、開いている編集の保存先を切り替える。
    const remaining = new SvelteSet(operations.map(({ seq }) => seq));
    const removed = stored.filter(
      (op) =>
        !remaining.has(op.seq) &&
        !settling.some(({ operation }) => operation.requestId === op.requestId),
    );
    const resolved: [Operation, ResolvedId][] = [];
    for (const operation of removed) {
      if (!("localId" in operation)) continue;
      const pair = await store.lookup(operation.localId);
      if (currentUser !== userId) return;
      if (pair) resolved.push([operation, pair]);
    }
    const waiting = new SvelteSet(
      stored.filter(({ state }) => state === "queued").map(({ seq }) => seq),
    );
    stored = operations.filter(({ state }) => state !== "sending");
    for (const [operation, pair] of resolved) resolveCreation(operation, pair);
    // pyfltr: allow-comment — 再読み込みの前や別タブで追加した同じ内容の記録を、未送信の追加が届いたものと取り違えない。
    for (const { localId, id } of created) createdRecords.set(id, localId);
    // pyfltr: allow-comment — 送れないと決まった操作は一覧に重ねなくなる。一覧を取り直してサーバーの最新状態へそろえる。
    const rejected = stored.filter(
      ({ seq, state }) => state === "failed" && waiting.has(seq),
    );
    if (rejected.length > 0)
      void dependencies.refresh(rejected).catch(() => undefined);
    const changedElsewhere = removed.filter(({ state }) => state === "queued");
    if (changedElsewhere.length) {
      settling = [
        ...settling,
        ...changedElsewhere.map((operation) => {
          const id = resolveId(targetOf(operation));
          const sent =
            sentElsewhere.delete(operation.requestId) || "localId" in operation;
          return { operation, sentId: sent && id > 0 ? id : undefined };
        }),
      ];
      kick();
    }
  }

  async function changed(sentRequestId?: string): Promise<void> {
    dependencies.announce?.(sentRequestId);
    await reload();
  }

  function schedule(): void {
    clearTimeout(retryTimer);
    if (currentUser === undefined) return;
    if (!stored.some(({ state }) => state === "queued") && !settling.length) {
      // pyfltr: allow-comment — 別タブが保存直後に閉じると通知も届かない。待機中も端末に残った操作を確認する。
      retryTimer = setTimeout(() => void drain(), RETRY_MAX_MS);
      return;
    }
    retryTimer = setTimeout(() => void drain(), retryDelay);
    retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
  }

  async function nextOperation(
    userId: number,
  ): Promise<StoredOperation | undefined> {
    const operations = await store.list(userId);
    for (const operation of operations) {
      if (
        "target" in operation &&
        operation.target < 0 &&
        operations.some(
          (other) =>
            "localId" in other &&
            other.localId === operation.target &&
            other.state === "sending",
        )
      )
        continue;
      if (operation.state === "queued") return operation;
      if (
        operation.state === "sending" &&
        !(await locks.isHeld(operationLock(operation)))
      ) {
        // pyfltr: allow-comment — 一覧を読んでからロックを調べる間に、別のタブで送信や破棄が済むことがある。
        const current = (await store.list(userId)).find(
          ({ seq }) => seq === operation.seq,
        );
        if (current?.state !== "sending") continue;
        const orphan = { ...current, state: "queued" as const };
        await store.put([orphan]);
        if (currentUser === userId) dependencies.onAdopted?.(orphan);
        await changed();
        return orphan;
      }
    }
  }

  async function markFailed(
    operation: StoredOperation,
    failure: NonNullable<Operation["failure"]>,
  ): Promise<void> {
    await store.put([{ ...operation, state: "failed", failure }]);
    await changed();
  }

  // pyfltr: allow-comment — 先頭の1件を送る。続けて次を送ってよければtrueを返す。
  async function sendNext(): Promise<boolean> {
    const userId = currentUser;
    if (userId === undefined || directSends > 0) return false;
    const operation = await nextOperation(userId);
    if (!operation || currentUser !== userId) return false;
    const target = targetOf(operation);
    if ("target" in operation && target <= 0) {
      await markFailed(operation, {
        conflict: false,
        message: "追加を送れなかったため、その後の変更も送っていません。",
      });
      return true;
    }
    let id: number;
    try {
      id = await withTimeout(
        operation,
        LATE_TIMEOUT_MS,
        dependencies.send(operation, target, true),
      );
    } catch (error) {
      const failure = dependencies.classify(error);
      if (failure === "retry") return false;
      const attempts = operation.attempts + 1;
      if (failure === "server" && attempts < MAX_SERVER_FAILURES) {
        await store.put([{ ...operation, attempts }]);
        return false;
      }
      await markFailed(operation, {
        conflict: failure === "conflict",
        message: dependencies.describeError(error),
      });
      return true;
    }
    const resolved = resolveSent(operation, id);
    if (currentUser === userId)
      settling = [...settling, { operation, sentId: id }];
    await store.complete(operation, resolved);
    await changed(operation.requestId);
    retryDelay = RETRY_BASE_MS;
    return true;
  }

  async function settle(): Promise<void> {
    const sent = settling;
    if (sent.length === 0) return;
    const groups = [
      sent.filter(({ operation }) => operation.kind.startsWith("task.")),
      sent.filter(({ operation }) => operation.kind.startsWith("record.")),
    ].filter((group) => group.length > 0);
    const done = new SvelteSet<OutboxEntry>();
    await Promise.all(
      groups.map(async (group) => {
        if (
          await dependencies.refresh(group.map(({ operation }) => operation))
        ) {
          for (const entry of group) done.add(entry);
        }
      }),
    );
    if (done.size > 0) {
      settling = settling.filter((entry) => !done.has(entry));
    }
  }

  async function drain(): Promise<void> {
    if (draining) {
      drainAgain = true;
      return;
    }
    draining = true;
    clearTimeout(retryTimer);
    try {
      do {
        drainAgain = false;
        await locks.tryHold(DRAIN_LOCK, async () => {
          while (await sendNext());
        });
        await reload();
        await settle();
      } while (drainAgain);
    } catch {
      console.warn(
        "未送信の操作を送れませんでした。操作は端末に残り、自動で送り直します。",
      );
    } finally {
      draining = false;
      schedule();
    }
  }

  function kick(): void {
    retryDelay = RETRY_BASE_MS;
    void drain();
  }

  function removeSending(requestId: string): void {
    if (sending.some((item) => item.requestId === requestId)) {
      sending = sending.filter((item) => item.requestId !== requestId);
    }
  }

  async function settleDirect(
    operation: Operation,
    id: number,
    shared: boolean,
  ): Promise<void> {
    const resolved = resolveSent(operation, id);
    removeSending(operation.requestId);
    if (
      operation.kind.startsWith("task.") &&
      currentUser === operation.userId
    ) {
      settling = [...settling, { operation, sentId: id }];
      void settle().then(() => {
        if (settling.length > 0) schedule();
      });
    }
    if (operation.seq !== undefined || (shared && resolved)) {
      await store.complete(operation, resolved).catch(() => schedule());
    }
  }

  // pyfltr: allow-comment — 保存先を使えない時も衝突した変更をこのタブで選べるようにする。IndexedDBの自動採番と区別するためseqは0にする。
  async function sendUnstored(
    operation: Operation,
    shared: boolean,
  ): Promise<SubmitResult> {
    const target = resolveId(targetOf(operation));
    try {
      const id = await dependencies.send(operation, target, false);
      await settleDirect(operation, id, shared);
      return { queued: false, id };
    } catch (error) {
      if (
        dependencies.classify(error) !== "conflict" ||
        currentUser !== operation.userId
      )
        throw error;
      volatile = [
        ...volatile,
        {
          ...operation,
          state: "failed",
          seq: 0,
          failure: {
            conflict: true,
            message: dependencies.describeError(error),
          },
        },
      ];
      return { queued: false, id: target, conflict: true };
    }
  }

  async function submitDirect(
    operation: Operation,
    previous: Promise<StatusRollback | undefined> | undefined,
    shared: boolean,
    persist: boolean,
  ): Promise<SubmitResult> {
    const added = persist
      ? await store.add(operation).catch(() => undefined)
      : undefined;
    const rollback = await previous;
    if (
      operation.kind === "task.update" &&
      operation.input.status !== undefined &&
      operation.base.status === rollback?.optimistic
    ) {
      operation.base = { ...operation.base, status: rollback.before };
      if (added?.kind === "task.update") {
        added.base = operation.base;
        await store.put([added]);
      }
    }
    if (!added) return sendUnstored(operation, shared);
    let waiting: boolean;
    try {
      waiting = (await store.list(operation.userId)).some(
        ({ state }) => state === "queued",
      );
    } catch {
      // pyfltr: allow-comment — 保存済みの操作をメモリーでも扱うと、破棄後に保存先から再送される。
      waiting = true;
    }
    const target = resolveId(targetOf(added));
    const queue = async (): Promise<SubmitResult> => {
      await store.put([{ ...added, state: "queued" }]);
      await changed();
      return { queued: true, id: target };
    };
    if (waiting || ("target" in added && target <= 0)) return queue();
    let id: number;
    try {
      id = await withTimeout(
        added,
        DIRECT_TIMEOUT_MS,
        dependencies.send(added, target, false),
      );
    } catch (error) {
      const failure = dependencies.classify(error);
      if (failure === "conflict") {
        await markFailed(added, {
          conflict: true,
          message: dependencies.describeError(error),
        });
        return { queued: false, id: target, conflict: true };
      }
      if (failure === "retry") {
        const result = await queue();
        dependencies.onQueued?.();
        return result;
      }
      await store.remove([added.seq]);
      throw error;
    }
    await settleDirect(added, id, shared);
    return { queued: false, id };
  }

  async function submit(
    draft: SubmittedOperation & { directOnly?: true | "attachments" },
  ): Promise<SubmitResult> {
    const operation: Operation = {
      requestId: crypto.randomUUID(),
      ...draft,
      userId: currentUser ?? 0,
      createdAt: new SvelteDate().toISOString(),
      state: "sending",
      attempts: 0,
    };
    const shared =
      draft.directOnly !== true &&
      currentUser !== undefined &&
      dependencies.isAvailable();
    const persist = shared && !draft.directOnly;
    if (operation.kind.startsWith("task.")) {
      sending = [...sending, operation];
    }
    directSends++;
    let result: SubmitResult | undefined;
    let settled: Promise<StatusRollback | undefined> | undefined;
    const key = `${operation.userId}:${operation.kind.startsWith("task.") ? "task" : "record"}:${resolveId(targetOf(operation))}`;
    try {
      const previous = directByTarget.get(key);
      const send = () => submitDirect(operation, previous, shared, persist);
      const sendingPromise = persist
        ? locks.hold(operationLock(operation), send)
        : send();
      // pyfltr: allow-comment — 後続操作が失敗した切り替えの仮表示を見ていた場合に備え、状態を変えない操作を越えて元の値を引き継ぐ。
      const status =
        operation.kind === "task.update" ? operation.input.status : undefined;
      settled = sendingPromise.then(
        () => (status === undefined ? previous : undefined),
        () =>
          operation.kind === "task.update" && status !== undefined
            ? { optimistic: status, before: operation.base.status }
            : previous,
      );
      directByTarget.set(key, settled);
      result = await sendingPromise;
      return result;
    } finally {
      removeSending(operation.requestId);
      directSends--;
      if (directByTarget.get(key) === settled) directByTarget.delete(key);
      if (result?.queued) kick();
      else if (stored.length > 0) void drain();
    }
  }

  const dependentsOf = (operation: Operation) =>
    "localId" in operation
      ? stored.filter(
          (other) => "target" in other && other.target === operation.localId,
        )
      : [];

  return {
    get entries() {
      return entries;
    },
    createdTasks,
    createdRecords,
    get failures() {
      const failed = stored
        .filter(({ state }) => state === "failed")
        .concat(volatile);
      const grouped = failed.flatMap(dependentsOf);
      return failed
        .filter((operation) => !grouped.includes(operation))
        .map((operation) => ({
          operation,
          dependents: dependentsOf(operation),
        }));
    },
    submit,
    kick,
    resolveId,
    async retry(operation: StoredOperation, overwrite = false) {
      if (operation.seq === 0) {
        await dependencies.send(
          { ...operation, overwrite },
          targetOf(operation),
          false,
        );
        volatile = volatile.filter((item) => item !== operation);
        if (currentUser === operation.userId)
          await dependencies.refresh([operation]);
        return;
      }
      await store.put(
        [operation, ...dependentsOf(operation)].map((target) => ({
          ...target,
          state: "queued" as const,
          attempts: 0,
          failure: undefined,
          overwrite: overwrite || target.overwrite,
        })),
      );
      await changed();
      kick();
    },
    async discard(operation: StoredOperation) {
      if (operation.seq === 0) {
        volatile = volatile.filter((item) => item !== operation);
        return;
      }
      await store.remove(
        [operation, ...dependentsOf(operation)].map(({ seq }) => seq),
      );
      await changed();
    },
    reload,
    // pyfltr: allow-comment — この利用者の操作だけを読み込み、送信を始める。戻り値は停止関数。
    start(userId: number): () => void {
      currentUser = userId;
      if (dependencies.isAvailable()) {
        reload().then(kick, schedule);
      }
      return () => {
        currentUser = undefined;
        clearTimeout(retryTimer);
        stored = [];
        volatile = [];
        settling = [];
        sending = [];
      };
    },
  };
}
export type Outbox = ReturnType<typeof createOutbox>;
