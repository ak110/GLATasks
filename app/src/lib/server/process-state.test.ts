import { formatLocalIso } from "#lib/date-time.ts";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  forgetProcessState,
  simulateShutdown,
} from "./process-state.test-support";

const generations = vi.hoisted(() => ({ evaluated: 0, calls: [] as number[] }));

vi.mock("$app/env", () => ({ building: false }));
vi.mock("./db", () => ({
  closeDb: vi.fn(),
  getDb: () => ({
    execute: vi.fn(async () => []),
    select: () => ({
      from: () => ({
        innerJoin: () => ({ where: async () => [] }),
      }),
    }),
  }),
}));

type ProcessStateModule = typeof import("./process-state");

async function loadProcessState(): Promise<ProcessStateModule> {
  vi.resetModules();
  return import("./process-state");
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  generations.evaluated = 0;
  generations.calls = [];
});

afterEach(() => {
  vi.clearAllTimers();
  forgetProcessState(
    "test.state",
    "interval.test.poll",
    "scheduler",
    "interval.scheduler.poll",
  );
  vi.useRealTimers();
});

describe("processState", () => {
  it("再評価後も同じ名前の状態を返し、作成は1回だけ行う", async () => {
    const create = () => ({ count: 0 });
    const first = (await loadProcessState()).processState("test.state", create);
    first.count = 3;
    const second = (await loadProcessState()).processState<typeof first>(
      "test.state",
      () => {
        throw new Error("既存の状態を再利用していない");
      },
    );
    expect(second).toBe(first);
    expect(second.count).toBe(3);
  });
});

describe("onProcessShutdown", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    forgetProcessState("shutdown.test.close");
  });

  it("本番では再評価を重ねても合図ごとに1回だけ、最後に渡した処理を呼ぶ", async () => {
    vi.stubEnv("PROD", true);
    const once = vi.spyOn(process, "once");
    const first = vi.fn();
    const latest = vi.fn();
    (await loadProcessState()).onProcessShutdown("test.close", first);
    (await loadProcessState()).onProcessShutdown("test.close", latest);

    const registered = once.mock.calls.filter(
      ([, listener]) => typeof listener === "function",
    );
    expect(registered.map(([signal]) => signal)).toEqual(["SIGTERM", "SIGINT"]);
    try {
      (registered[0][1] as () => void)();
      expect(first).not.toHaveBeenCalled();
      expect(latest).toHaveBeenCalledOnce();
    } finally {
      for (const [signal, listener] of registered) {
        process.removeListener(signal, listener as () => void);
      }
      once.mockRestore();
    }
  });

  it("本番以外では合図の既定の動作を残すため登録しない", async () => {
    vi.stubEnv("PROD", false);
    const once = vi.spyOn(process, "once");
    (await loadProcessState()).onProcessShutdown("test.close", vi.fn());
    expect(once).not.toHaveBeenCalled();
    once.mockRestore();
  });
});

describe("processInterval", () => {
  it("再評価を重ねてもタイマーは1本で、次の周期は最後に渡した処理を呼ぶ", async () => {
    const calls: string[] = [];
    const first = (await loadProcessState()).processInterval(
      "test.poll",
      1000,
      () => calls.push("first"),
    );
    first.start();
    const second = (await loadProcessState()).processInterval(
      "test.poll",
      1000,
      () => calls.push("second"),
    );
    second.start();

    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toEqual(["second"]);

    first.stop();
    expect(second.running).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toEqual(["second"]);
  });
});

describe("schedulerのモジュール再評価", () => {
  beforeAll(async () => {
    await import("./scheduler");
    await import("../../routes/healthcheck/ready/+server");
  }, 60_000);

  type Generation = {
    scheduler: typeof import("./scheduler");
    ready: typeof import("../../routes/healthcheck/ready/+server");
  };

  async function loadGeneration(): Promise<Generation> {
    vi.resetModules();
    const generation = ++generations.evaluated;
    vi.doMock("./calorie-scheduler", () => ({
      processCalorieAutoRecords: vi.fn(async () => {
        generations.calls.push(generation);
        return { userIds: [], succeeded: true };
      }),
    }));
    return {
      scheduler: await import("./scheduler"),
      ready: await import("../../routes/healthcheck/ready/+server"),
    };
  }

  it("再評価後の起動呼出しで周期が増えず、healthと次の周期が同じ実行と更新後の処理を表す", async () => {
    const before = await loadGeneration();
    before.scheduler.startScheduler();
    await vi.advanceTimersByTimeAsync(0);
    expect(generations.calls).toEqual([1]);

    const after = await loadGeneration();
    after.scheduler.startScheduler();
    await vi.advanceTimersByTimeAsync(0);
    expect(generations.calls).toEqual([1]);

    const response = await after.ready.GET();
    expect(response.status).toBe(200);
    expect((await response.json()).scheduler).toMatchObject({
      status: "ok",
      last_success_at: formatLocalIso(new Date("2026-01-01T00:00:00.000Z")),
    });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(generations.calls).toEqual([1, 2]);
    expect(after.scheduler.getSchedulerHealth().last_success_at).toBe(
      formatLocalIso(new Date("2026-01-01T00:01:00.000Z")),
    );
    expect(before.scheduler.getSchedulerHealth().last_success_at).toBe(
      formatLocalIso(new Date("2026-01-01T00:01:00.000Z")),
    );

    after.scheduler.stopScheduler();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(generations.calls).toEqual([1, 2]);
  });

  it.each([false, true])(
    "旧版の終了後の次の周期から実行する（再評価時に実行中: %s）",
    async (processing) => {
      const { processState, processInterval } = await loadProcessState();
      const previous = processState("scheduler", () => ({
        started: true,
        processing,
        lastRunFailed: false,
      }));
      processInterval("scheduler.poll", 60_000, vi.fn()).start();
      const { scheduler } = await loadGeneration();
      scheduler.startScheduler();
      await vi.advanceTimersByTimeAsync(processing ? 60_000 : 0);
      expect(generations.calls).toEqual([]);
      previous.processing = false;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(generations.calls).toEqual([1]);
      scheduler.stopScheduler();
    },
  );

  it("実行中の排他は再評価をまたいで同じ実行に適用される", async () => {
    let release: () => void = () => {};
    const before = await loadGeneration();
    const blocked = vi.mocked(
      (await import("./calorie-scheduler")).processCalorieAutoRecords,
    );
    blocked.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ userIds: [], succeeded: true });
        }),
    );
    before.scheduler.startScheduler();
    await vi.advanceTimersByTimeAsync(0);

    const after = await loadGeneration();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(generations.calls).toEqual([]);
    expect(after.scheduler.getSchedulerHealth().status).toBe("starting");

    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(after.scheduler.getSchedulerHealth().status).toBe("ok");
    after.scheduler.stopScheduler();
  });

  it.each(["scheduler", "http", "request"] as const)(
    "%sが最後に終わるときも、全処理が終わってからDBを閉じる",
    async (last) => {
      const { signal, restore } = simulateShutdown();
      try {
        const { scheduler } = await loadGeneration();
        const { closeDb } = await import("./db");
        vi.mocked(closeDb).mockClear();
        const { init, handle } = await import("../../hooks.server");
        const cycle = Promise.withResolvers<{
          userIds: number[];
          succeeded: boolean;
        }>();
        vi.mocked(
          (await import("./calorie-scheduler")).processCalorieAutoRecords,
        ).mockReturnValueOnce(cycle.promise);
        await init();
        await vi.advanceTimersByTimeAsync(0);
        const request = Promise.withResolvers<Response>();
        const url = new URL("http://localhost/healthcheck");
        const pending = handle({
          event: {
            request: new Request(url),
            url,
            cookies: { get: () => undefined },
            locals: {},
          } as unknown as Parameters<typeof handle>[0]["event"],
          resolve: () => request.promise,
        });
        signal("SIGTERM");
        const finish = {
          scheduler: () => cycle.resolve({ userIds: [], succeeded: true }),
          http: () => signal("sveltekit:shutdown"),
          request: () => request.resolve(new Response()),
        };
        for (const [name, done] of Object.entries(finish))
          if (name !== last) done();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(closeDb).not.toHaveBeenCalled();
        finish[last]();
        await pending;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(scheduler.getSchedulerHealth().status).toBe("ok");
        expect(generations.calls).toEqual([]);
        expect(closeDb).toHaveBeenCalledOnce();
      } finally {
        restore();
      }
    },
  );
});
