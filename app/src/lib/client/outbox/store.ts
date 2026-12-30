import type { Operation, StoredOperation } from "./operations.ts";

// pyfltr: allow-comment — 送信で決まった、端末で付けた仮のIDと実際のIDの組。
export type ResolvedId = { localId: number; id: number };

// pyfltr: allow-comment — 操作の保存先
// pyfltr: allow-comment — `complete`は組を記録し、`add`と`put`は、組のある仮のIDを実際のIDへ直して保存する。
// pyfltr: allow-comment — どれも1つのトランザクションで行うため、追加の完了とどう前後しても、仮のIDのまま取り残されない。
export interface OutboxStore {
  add(operation: Operation): Promise<StoredOperation>;
  list(userId: number): Promise<StoredOperation[]>;
  lookup(localId: number): Promise<ResolvedId | undefined>;
  put(operations: readonly StoredOperation[]): Promise<void>;
  remove(seqs: readonly number[]): Promise<void>;
  complete(operation: Operation, resolved?: ResolvedId): Promise<void>;
}

export function retarget<T extends Operation>(
  operation: T,
  { localId, id }: ResolvedId,
): T {
  return "target" in operation && operation.target === localId
    ? { ...operation, target: id }
    : operation;
}

// pyfltr: allow-comment — 同じ一覧から続けて追加した記録も、再読み込み後に先の確定行を自分の追加と取り違えないようにする。
export function afterCreation(
  other: StoredOperation,
  created: Operation,
  pair: ResolvedId,
): StoredOperation {
  if (
    created.kind === "record.create" &&
    other.kind === "record.create" &&
    other.afterId !== undefined &&
    created.seq !== undefined &&
    other.seq > created.seq
  )
    return { ...other, afterId: Math.max(other.afterId, pair.id) };
  return retarget(other, pair);
}

const DB_NAME = "glatasks-outbox";
const OPERATIONS = "operations";
const RESOLVED = "resolvedIds";
// pyfltr: allow-comment — 仮のIDは作成時刻から作る。閉じ忘れた画面が古い仮のIDを使う期間を覆う。
const RESOLVED_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function openDatabase(): Promise<IDBDatabase> {
  const request = indexedDB.open(DB_NAME, 1);
  request.onupgradeneeded = () => {
    request.result
      .createObjectStore(OPERATIONS, { keyPath: "seq", autoIncrement: true })
      .createIndex("userId", "userId");
    request.result.createObjectStore(RESOLVED, { keyPath: "localId" });
  };
  return requestResult(request);
}

export function createIndexedDbStore(): OutboxStore & {
  reserveLocalId(): Promise<number>;
} {
  let opened: Promise<IDBDatabase> | undefined;

  async function run<T>(
    mode: IDBTransactionMode,
    body: (operations: IDBObjectStore, resolved: IDBObjectStore) => Promise<T>,
  ): Promise<T> {
    opened ??= openDatabase();
    let database: IDBDatabase;
    try {
      database = await opened;
    } catch (error) {
      opened = undefined;
      throw error;
    }
    database.onclose = () => (opened = undefined);
    const transaction = database.transaction([OPERATIONS, RESOLVED], mode, {
      durability: "strict",
    });
    const committed = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    const [result] = await Promise.all([
      body(
        transaction.objectStore(OPERATIONS),
        transaction.objectStore(RESOLVED),
      ),
      committed,
    ]);
    return result;
  }

  const list = (operations: IDBObjectStore, userId: number) =>
    requestResult<StoredOperation[]>(operations.index("userId").getAll(userId));

  async function prepare<T extends Operation>(
    operation: T,
    resolved: IDBObjectStore,
  ): Promise<T> {
    // pyfltr: allow-comment — 画面の状態はProxyを含み、IndexedDBはProxyを保存できない。操作はJSONで表せる値だけを持つ。
    const plain = JSON.parse(JSON.stringify(operation)) as T;
    if (!("target" in plain) || plain.target > 0) return plain;
    const found = await requestResult<ResolvedId | undefined>(
      resolved.get(plain.target),
    );
    return found ? retarget(plain, found) : plain;
  }

  return {
    reserveLocalId: () =>
      run("readwrite", async (operations) => {
        // pyfltr: allow-comment — 自動採番は1から始まる。0には全タブ共通の採番値だけを置き、userIdの索引から外す。
        const last = await requestResult<{ localId: number } | undefined>(
          operations.get(0),
        );
        const localId = Math.min((last?.localId ?? 0) - 1, -Date.now());
        operations.put({ seq: 0, localId });
        return localId;
      }),
    add: (operation) =>
      run("readwrite", async (operations, resolved) => {
        const prepared = await prepare(operation, resolved);
        const seq = Number(await requestResult(operations.add(prepared)));
        return { ...prepared, seq };
      }),
    list: (userId) => run("readonly", (operations) => list(operations, userId)),
    lookup: (localId) =>
      run("readonly", async (_, resolved) =>
        requestResult<ResolvedId | undefined>(resolved.get(localId)),
      ),
    put: (changed) =>
      run("readwrite", async (operations, resolved) => {
        for (const operation of changed)
          operations.put(await prepare(operation, resolved));
      }),
    remove: (seqs) =>
      run("readwrite", async (operations) => {
        for (const seq of seqs) operations.delete(seq);
      }),
    complete: (operation, pair) =>
      run("readwrite", async (operations, resolved) => {
        if (operation.seq !== undefined) operations.delete(operation.seq);
        if (!pair) return;
        resolved.put(pair);
        resolved.delete(
          IDBKeyRange.lowerBound(-(Date.now() - RESOLVED_TTL_MS)),
        );
        for (const other of await list(operations, operation.userId))
          operations.put(afterCreation(other, operation, pair));
      }),
  };
}

export interface OutboxLocks {
  hold<T>(name: string, run: () => Promise<T>): Promise<T>;
  // pyfltr: allow-comment — 他のタブが持っている時は何もせずに戻る。
  tryHold(name: string, run: () => Promise<void>): Promise<void>;
  isHeld(name: string): Promise<boolean>;
}

export const webLocks: OutboxLocks = {
  hold: (name, run) => navigator.locks.request(name, run),
  tryHold: (name, run) =>
    navigator.locks.request(name, { ifAvailable: true }, (lock) =>
      lock ? run() : undefined,
    ),
  isHeld: async (name) =>
    ((await navigator.locks.query()).held ?? []).some(
      (lock) => lock.name === name,
    ),
};
