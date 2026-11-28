import { type QueryClient, QueryObserver } from "@tanstack/svelte-query";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { queryClient } from "./query-client.ts";
import { activeTasksOptions, queryKeys } from "./query-options.ts";
import { invalidateEventQueries } from "./query-sync.ts";
import { CONNECTIVITY_RECOVERED_EVENT } from "./sse/connection-recovery.svelte.ts";

const { listActiveTasks } = vi.hoisted(() => ({ listActiveTasks: vi.fn() }));
vi.mock("#lib/client/trpc.ts", () => ({
  trpc: { tasks: { listActive: { query: listActiveTasks } } },
}));
vi.mock("#lib/client/sse/sse-subscribe.ts", () => ({
  subscribeOnMount: vi.fn(),
}));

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

type Step = { kind: "operation" } | { kind: "resolve"; index: number };

type CaseResult = {
  shown: (number | undefined)[];
  latest: number;
  pending: number;
  operationsLeft: number;
};

async function runCase(
  target: Target,
  operations: readonly Operation[],
  steps: readonly Step[],
): Promise<CaseResult> {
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
  const shown: (number | undefined)[] = [];
  const record = () =>
    shown.push(target.versionOf(queryClient.getQueryData(target.queryKey)));
  let next = 0;
  try {
    await settle();
    record();
    for (const step of steps) {
      if (step.kind === "resolve") {
        pending.splice(step.index, 1)[0]?.resolve();
      } else {
        const operation = operations[next++];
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
          window.dispatchEvent(new Event(CONNECTIVITY_RECOVERED_EVENT));
        }
      }
      await settle();
      record();
    }
    return {
      shown,
      latest: server,
      pending: pending.length,
      operationsLeft: operations.length - next,
    };
  } finally {
    for (const item of pending) item.resolve();
    unsubscribe();
    await settle();
  }
}

function describeSteps(
  operations: readonly Operation[],
  steps: readonly Step[],
) {
  let next = 0;
  return steps
    .map((step) =>
      step.kind === "operation" ? operations[next++] : `応答${step.index}`,
    )
    .join("→");
}

async function exploreSchedules(
  target: Target,
  operations: readonly Operation[],
  prefix: readonly Step[],
  failures: string[],
): Promise<number> {
  const result = await runCase(target, operations, prefix);
  if (result.pending === 0 && result.operationsLeft === 0) {
    const shownVersions = result.shown.filter(
      (version): version is number => version !== undefined,
    );
    const regressed = shownVersions.some(
      (version, index) => index > 0 && version < shownVersions[index - 1],
    );
    const last = result.shown.at(-1);
    if (regressed || last !== result.latest) {
      failures.push(
        `${describeSteps(operations, prefix)}: 表示の推移v${result.shown.join(",v")} 最新v${result.latest}`,
      );
    }
    return 1;
  }
  let count = 0;
  if (result.operationsLeft > 0) {
    count += await exploreSchedules(
      target,
      operations,
      [...prefix, { kind: "operation" }],
      failures,
    );
  }
  for (let index = 0; index < result.pending; index++) {
    count += await exploreSchedules(
      target,
      operations,
      [...prefix, { kind: "resolve", index }],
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

describe(`通知・重複・再接続・通信回復の${SEQUENCES.length}通りの並びと、操作の間を含む全ての応答の順`, () => {
  it.each(TARGETS.map((target) => [target.name, target] as const))(
    "%sは表示が古い状態へ戻らず、最後にサーバーの最新状態へそろう",
    async (_name, target) => {
      const failures: string[] = [];
      let cases = 0;
      for (const operations of SEQUENCES) {
        cases += await exploreSchedules(target, operations, [], failures);
      }
      console.info(
        `${target.name}: ${SEQUENCES.length}並び・${cases}通りを確かめた`,
      );
      expect(failures).toEqual([]);
    },
    120_000,
  );
});
