/**
 * @fileoverview モジュールの再評価をまたいでサーバー状態と周期処理を保持する共通の所有機構
 *
 * 開発サーバーはコード更新のたびに同じNode.jsプロセスでサーバーモジュールを再評価する。
 * MCPセッション・SSE接続・OAuth認可コード・schedulerの状態をモジュール変数に置くと、
 * 再評価前に開始した要求・接続が旧世代の表に残り、新世代の処理から到達できなくなる。
 *
 * 本モジュールは、世代を越えて保持する状態（表・カウンター・フラグ）と周期タイマーだけを
 * `globalThis`上へ置き、業務処理は各モジュールの最新の評価に置く。
 * 周期処理は名前ごとに1本のタイマーを保持し、モジュールが評価されるたびに呼び出す処理を
 * 最新の関数へ差し替えるため、再評価でタイマーが増えず、次の周期は更新後の処理を呼ぶ。
 * 本番では各モジュールが1回だけ評価されるため、保持の有無で挙動は変わらない。
 * DB接続プールは`db.ts`が同じ方針で保持する。
 */

const KEY_PREFIX = "glatasks.server.state.";

type Holder = Record<symbol, unknown>;

function holder(): Holder {
  return globalThis as unknown as Holder;
}

export function processState<T>(name: string, create: () => T): T {
  const key = Symbol.for(KEY_PREFIX + name);
  const store = holder();
  if (!(key in store)) store[key] = create();
  return store[key] as T;
}

interface IntervalEntry {
  handler: () => void;
  timer: ReturnType<typeof setInterval> | undefined;
}

export interface ProcessInterval {
  start(): void;
  stop(): void;
  readonly running: boolean;
}

export function processInterval(
  name: string,
  intervalMs: number,
  handler: () => void,
  options: { unref?: boolean } = {},
): ProcessInterval {
  const entry = processState<IntervalEntry>(`interval.${name}`, () => ({
    handler,
    timer: undefined,
  }));
  entry.handler = handler;
  return {
    start() {
      if (entry.timer !== undefined) return;
      entry.timer = setInterval(() => entry.handler(), intervalMs);
      if (options.unref) entry.timer.unref();
    },
    stop() {
      if (entry.timer === undefined) return;
      clearInterval(entry.timer);
      entry.timer = undefined;
    },
    get running() {
      return entry.timer !== undefined;
    },
  };
}

// pyfltr: allow-comment — HTTP切断後にもリクエスト処理が続き、MCPでは応答を返した後にもツールが動く。
const pending = new Set<Promise<unknown>>();
let draining = false;

export function runServerOperation<T>(
  operation: () => Promise<T>,
): Promise<T> | undefined {
  if (draining) return undefined;
  const task = Promise.resolve().then(operation);
  pending.add(task);
  return task.finally(() => pending.delete(task));
}

export async function drainServerOperations(): Promise<void> {
  draining = true;
  await Promise.allSettled(pending);
}

interface ShutdownEntry {
  handler: () => void;
}

export function onProcessShutdown(name: string, handler: () => void): void {
  if (!import.meta.env.PROD) return;
  let created = false;
  const entry = processState<ShutdownEntry>(`shutdown.${name}`, () => {
    created = true;
    return { handler };
  });
  entry.handler = handler;
  if (!created) return;
  const run = (): void => entry.handler();
  process.once("SIGTERM", run);
  process.once("SIGINT", run);
}
