import { QueryClient, QueryObserver } from "@tanstack/svelte-query";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { activeTasksOptions, queryKeys } from "./query-options.ts";
import { refetchLatest } from "./query-refetch.ts";
import { invalidateEventQueries } from "./query-sync.ts";

const { listActiveTasks } = vi.hoisted(() => ({ listActiveTasks: vi.fn() }));
vi.mock("#lib/client/trpc.ts", () => ({
  trpc: { tasks: { listActive: { query: listActiveTasks } } },
}));
vi.mock("#lib/client/sse/sse-subscribe.ts", () => ({
  subscribeOnMount: vi.fn(),
}));

const queryClient = new QueryClient();

type Operation = "update" | "duplicate" | "reconnect" | "recover";
const OPERATIONS: readonly Operation[] = [
  "update",
  "duplicate",
  "reconnect",
  "recover",
];

function sequences(maxLength: number): Operation[][] {
  const result: Operation[][] = [];
  const extend = (prefix: Operation[]) => {
    if (prefix.length > 0) result.push(prefix);
    if (prefix.length === maxLength) return;
    for (const operation of OPERATIONS) extend([...prefix, operation]);
  };
  extend([]);
  return result;
}

type Pending = { version: number; resolve: () => void };

type Target = {
  name: string;
  queryKey: readonly unknown[];
  observe: (
    client: QueryClient,
    fetchVersion: () => Promise<number>,
  ) => { subscribe: (listener: () => void) => () => void };
  versionOf: (data: unknown) => number | undefined;
};

const TARGETS: readonly Target[] = [
  {
    name: "タスク一覧（staleTime: Infinity）",
    queryKey: queryKeys.activeTasks,
    observe: (client, fetchVersion) => {
      listActiveTasks.mockImplementation(async () => {
        const version = await fetchVersion();
        return {
          mode: "full",
          tasks: [],
          serverTime: new Date(version * 1000).toISOString(),
        };
      });
      return new QueryObserver(client, activeTasksOptions(client));
    },
    versionOf: (data) =>
      data === undefined
        ? undefined
        : new Date((data as { serverTime: string }).serverTime).getTime() /
          1000,
  },
  {
    name: "リスト一覧（既定のstaleTime）",
    queryKey: queryKeys.list("active"),
    observe: (client, fetchVersion) =>
      new QueryObserver(client, {
        queryKey: queryKeys.list("active"),
        queryFn: fetchVersion,
      }),
    versionOf: (data) => data as number | undefined,
  },
];

async function settle() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

async function runCase(
  target: Target,
  operations: readonly Operation[],
  resolveOrder: readonly number[],
): Promise<{ cached: number | undefined; latest: number; pending: number }> {
  queryClient.clear();
  let server = 0;
  const pending: Pending[] = [];
  const fetchVersion = () => {
    const version = server;
    const deferred = Promise.withResolvers<number>();
    pending.push({ version, resolve: () => deferred.resolve(version) });
    return deferred.promise;
  };
  const observer = target.observe(queryClient, fetchVersion);
  const unsubscribe = observer.subscribe(() => undefined);
  try {
    await settle();
    for (const operation of operations) {
      if (operation === "update") {
        server++;
        void invalidateEventQueries(queryClient, "tasks:updated");
      } else if (operation === "duplicate") {
        void invalidateEventQueries(queryClient, "tasks:updated");
      } else if (operation === "reconnect") {
        server++;
        void queryClient.resetQueries();
      } else {
        server++;
        void refetchLatest(queryClient);
      }
      await settle();
    }
    for (const index of resolveOrder) {
      pending.splice(index, 1)[0]?.resolve();
      await settle();
    }
    return {
      cached: target.versionOf(queryClient.getQueryData(target.queryKey)),
      latest: server,
      pending: pending.length,
    };
  } finally {
    for (const item of pending) item.resolve();
    unsubscribe();
    await settle();
  }
}

async function exploreResolveOrders(
  target: Target,
  operations: readonly Operation[],
  prefix: readonly number[],
  failures: string[],
): Promise<number> {
  const result = await runCase(target, operations, prefix);
  if (result.pending === 0) {
    if (result.cached !== result.latest) {
      failures.push(
        `${operations.join("→")} / 解決順[${prefix.join(",")}]: 表示v${result.cached} 最新v${result.latest}`,
      );
    }
    return 1;
  }
  let count = 0;
  for (let index = 0; index < result.pending; index++) {
    count += await exploreResolveOrders(
      target,
      operations,
      [...prefix, index],
      failures,
    );
  }
  return count;
}

const SEQUENCES = sequences(3);

beforeAll(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterAll(() => {
  queryClient.clear();
  vi.restoreAllMocks();
});

describe(`通知・重複・再接続・通信回復の${SEQUENCES.length}通りの並びと全ての解決順`, () => {
  it.each(TARGETS.map((target) => [target.name, target] as const))(
    "%sは最後にサーバーの最新状態へそろう",
    async (_name, target) => {
      const failures: string[] = [];
      let cases = 0;
      for (const operations of SEQUENCES) {
        cases += await exploreResolveOrders(target, operations, [], failures);
      }
      console.info(
        `${target.name}: ${SEQUENCES.length}並び・${cases}通りを確かめた`,
      );
      expect(failures).toEqual([]);
    },
    120_000,
  );
});
