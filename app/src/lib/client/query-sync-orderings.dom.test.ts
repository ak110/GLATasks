import type { RouterOutputs } from "#lib/client/trpc.ts";
import { type QueryClient, QueryObserver } from "@tanstack/svelte-query";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { queryClient } from "./query-client.ts";
import { activeTasksOptions, queryKeys } from "./query-options.ts";
import { refetchFull } from "./query-refetch.ts";
import { invalidateEventQueries } from "./query-sync.ts";
import { CONNECTIVITY_RECOVERED_EVENT } from "./sse/connection-recovery.svelte.ts";

const { listActiveTasks } = vi.hoisted(() => ({
  listActiveTasks: vi.fn<() => Promise<RouterOutputs["tasks"]["listActive"]>>(),
}));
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
      listActiveTasks.mockImplementation(
        async (): Promise<RouterOutputs["tasks"]["listActive"]> => {
          const version = await fetchVersion();
          return {
            mode: "full",
            tasks: [
              {
                id: 1,
                listId: 1,
                title: String(version),
                notes: "",
                status: "active",
                kind: "normal",
                tags: [],
                sortOrder: 0,
                updated: new Date(version * 1000).toISOString(),
                attachments: [],
              },
            ],
            serverTime: new Date(version * 1000).toISOString(),
          };
        },
      );
      return new QueryObserver(client, activeTasksOptions(client));
    },
    versionOf: (data) => {
      if (data === undefined) return undefined;
      const tasks = (data as { tasks: { title: string }[] }).tasks;
      return tasks.length > 0 ? Number(tasks[0].title) : undefined;
    },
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
  steps: Step[];
  shown: (number | undefined)[];
  latest: number;
  untried: Step[][];
};

// pyfltr: allow-comment — 途中の状態ごとに最初からやり直さないよう、`prefix`の後は最初に選べる手で最後まで進め、選ばなかった手で始まる手順を`untried`で返す。
async function runCase(
  target: Target,
  operations: readonly Operation[],
  prefix: readonly Step[],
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
  const steps: Step[] = [];
  const untried: Step[][] = [];
  let next = 0;
  try {
    await settle();
    record();
    while (next < operations.length || pending.length > 0) {
      let step = prefix[steps.length];
      if (step === undefined) {
        const choices: Step[] = pending.map((_, index) => ({
          kind: "resolve",
          index,
        }));
        if (next < operations.length) choices.unshift({ kind: "operation" });
        step = choices[0];
        for (const choice of choices.slice(1).reverse()) {
          untried.push([...steps, choice]);
        }
      }
      steps.push(step);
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
          void refetchFull(queryClient);
        } else {
          server++;
          window.dispatchEvent(new Event(CONNECTIVITY_RECOVERED_EVENT));
        }
      }
      await settle();
      record();
    }
    return { steps, shown, latest: server, untried };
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
  failures: string[],
): Promise<number> {
  let count = 0;
  const remaining: Step[][] = [[]];
  for (
    let prefix = remaining.pop();
    prefix !== undefined;
    prefix = remaining.pop()
  ) {
    const result = await runCase(target, operations, prefix);
    remaining.push(...result.untried);
    count++;
    const shownVersions = result.shown.filter(
      (version): version is number => version !== undefined,
    );
    const firstDefined = result.shown.findIndex(
      (version) => version !== undefined,
    );
    const dropped =
      firstDefined !== -1 &&
      result.shown.slice(firstDefined).some((version) => version === undefined);
    const regressed = shownVersions.some(
      (version, index) => index > 0 && version < shownVersions[index - 1],
    );
    const last = result.shown.at(-1);
    if (dropped || regressed || last !== result.latest) {
      failures.push(
        `${describeSteps(operations, result.steps)}: 表示の推移v${result.shown.join(",v")} 最新v${result.latest}`,
      );
    }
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
        cases += await exploreSchedules(target, operations, failures);
      }
      console.info(
        `${target.name}: ${SEQUENCES.length}並び・${cases}通りを確かめた`,
      );
      expect(failures).toEqual([]);
    },
    120_000,
  );
});
