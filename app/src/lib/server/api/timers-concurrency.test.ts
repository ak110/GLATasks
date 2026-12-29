import { beforeEach, expect, it, vi } from "vitest";
import type { timers } from "../schema.ts";

const boundary = vi.hoisted(() => ({
  getDb: vi.fn(),
}));
vi.mock("../db", () => ({ getDb: boundary.getDb }));
import {
  adjustTimer,
  deleteTimer,
  pauseTimer,
  resetTimer,
  setTimerTime,
  startTimer,
  stopTimer,
  updateTimer,
} from "./timers.ts";

type Row = typeof timers.$inferSelect;

beforeEach(() => vi.clearAllMocks());

function setupRace(oldRunning = 1) {
  const oldStart = new Date("2026-01-01T00:00:00Z");
  const newStart = new Date("2026-01-01T00:01:00Z");
  let row: Row = {
    id: 1,
    user_id: 1,
    name: "timer",
    mode: "countdown",
    base_seconds: 60,
    adjust_minutes: 1,
    target_minutes: null,
    remaining_seconds: 60,
    started_at: oldStart,
    run_number: 1,
    started_by_tab_id: null,
    running: 1,
    expired: 0,
    ephemeral: 0,
    ring_seconds: 3,
    sort_order: 0,
    created: oldStart,
    updated: oldStart,
  };
  let locked = false;
  const select = () => {
    const snapshot = { ...row, running: oldRunning };
    row = { ...row, started_at: newStart, running: 1 };
    const query = {
      from: () => query,
      where: () => query,
      limit: () => query,
      for: () => {
        locked = true;
        return query;
      },
      then: (resolve: (rows: Row[]) => unknown) =>
        Promise.resolve(resolve([locked ? row : snapshot])),
    };
    return query;
  };
  const db = {
    select,
    update: () => ({
      set: (values: Partial<Row>) => ({
        where: async () => {
          row = { ...row, ...values };
        },
      }),
    }),
    transaction: async (callback: (connection: unknown) => unknown) =>
      callback(db),
  };
  boundary.getDb.mockReturnValue(db);
  return { oldStart, read: () => row };
}

it("停止要求はロック取得後の実行を照合し、新しい実行を変更しない", async () => {
  const race = setupRace();
  await stopTimer(1, 1, race.oldStart.toISOString());
  expect(race.read().running).toBe(1);
  expect(race.read().expired).toBe(0);
});

it("mode変更の可否はロック取得後のrunningで判定する", async () => {
  const race = setupRace(0);
  await expect(
    updateTimer(1, 1, {
      mode: "alarm",
      targetMinutes: 60,
      tzOffsetMinutes: 0,
    }),
  ).rejects.toThrow("timer_is_running");
  expect(race.read().mode).toBe("countdown");
});

const epoch = new Date("2026-01-01T00:00:00Z");
const actions = [
  ["startTimer", () => startTimer(1, 1, 0)],
  ["pauseTimer", () => pauseTimer(1, 1)],
  ["resetTimer", () => resetTimer(1, 1, 0)],
  ["adjustTimer(+1)", () => adjustTimer(1, 1, 1)],
  ["adjustTimer(-1)", () => adjustTimer(1, 1, -1)],
  ["stopTimer()", () => stopTimer(1, 1)],
  [
    "stopTimer(saved)",
    (row?: Row) =>
      stopTimer(1, 1, row?.started_at?.toISOString() ?? epoch.toISOString()),
  ],
  ["stopTimer(stale)", () => stopTimer(1, 1, epoch.toISOString())],
  ["setTimerTime(0)", () => setTimerTime(1, 1, 0)],
  ["setTimerTime(60)", () => setTimerTime(1, 1, 60)],
  [
    "updateTimer(mode)",
    (row?: Row) =>
      updateTimer(
        1,
        1,
        row?.mode === "alarm"
          ? { mode: "countdown", baseSeconds: 60 }
          : { mode: "alarm", targetMinutes: 60, tzOffsetMinutes: 0 },
      ),
  ],
  ["updateTimer(name)", () => updateTimer(1, 1, { name: "renamed" })],
  [
    "updateTimer(target)",
    () => updateTimer(1, 1, { targetMinutes: 2, tzOffsetMinutes: 0 }),
  ],
  ["deleteTimer", () => deleteTimer(1, 1)],
] as const;

function isolatedRow(initial: Row) {
  let row: Row | undefined = initial;
  let transaction = false;
  let locked = false;
  const db = {
    select: () => {
      const query = {
        from: () => query,
        where: () => query,
        limit: () => query,
        for: (mode: string) => {
          expect(transaction).toBe(true);
          expect(mode).toBe("update");
          locked = true;
          return query;
        },
        then: (resolve: (rows: Row[]) => unknown) =>
          Promise.resolve(resolve(row ? [{ ...row }] : [])),
      };
      return query;
    },
    update: () => ({
      set: (values: Partial<Row>) => ({
        where: async () => {
          expect(transaction && locked).toBe(true);
          if (!row) throw new Error("削除済みの行への更新");
          row = { ...row, ...values };
        },
      }),
    }),
    delete: () => ({
      where: async () => {
        row = undefined;
      },
    }),
    transaction: async (callback: (connection: unknown) => Promise<void>) => {
      transaction = true;
      locked = false;
      try {
        await callback(db);
      } finally {
        transaction = false;
      }
    },
  };
  boundary.getDb.mockReturnValue(db);
  return () => row;
}

function savedState(row: Row) {
  const state = row.expired
    ? "expired"
    : row.running
      ? "running"
      : row.remaining_seconds === 0
        ? "zero"
        : "stopped";
  return `${row.mode}/${state}`;
}

it("単一タイマーの有界な操作列で保存状態と拒否条件を保つ", async () => {
  let checked = 0;
  const successfulActions = new Set<(typeof actions)[number][0]>();
  const savedStates = new Set<string>();
  const scenarios = new Set<string>();
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    for (const mode of ["countdown", "alarm"] as const) {
      for (const state of ["zero", "stopped", "running", "expired"] as const) {
        for (const elapsed of [1, 61]) {
          const initial: Row = {
            id: 1,
            user_id: 1,
            name: "timer",
            mode,
            base_seconds: mode === "alarm" ? 0 : 60,
            target_minutes: mode === "alarm" ? 1 : null,
            adjust_minutes: 1,
            remaining_seconds: state === "zero" || state === "expired" ? 0 : 60,
            started_at: state === "running" ? epoch : null,
            run_number: 1,
            started_by_tab_id: null,
            running: Number(state === "running"),
            expired: Number(state === "expired"),
            ephemeral: 0,
            ring_seconds: 3,
            sort_order: 0,
            created: epoch,
            updated: epoch,
          };
          for (const first of actions) {
            for (const second of actions) {
              const read = isolatedRow(initial);
              const pair = [first, second];
              for (const [index, [name, run]] of pair.entries()) {
                vi.setSystemTime(epoch.getTime() + (elapsed + index) * 1000);
                const before = read();
                const trace = `${mode}/${state}/${elapsed}: ${first[0]} → ${second[0]} (手順 ${index + 1})`;
                const operation = run(initial);
                if (name !== "deleteTimer" && !before) {
                  await expect(operation, trace).rejects.toThrow(
                    "not_found_or_forbidden",
                  );
                  expect(read(), trace).toBeUndefined();
                  scenarios.add("削除後の更新を拒否");
                } else if (
                  before?.running &&
                  (name.startsWith("setTimerTime") ||
                    (name === "updateTimer(mode)" &&
                      before.mode === initial.mode))
                ) {
                  await expect(operation, trace).rejects.toThrow(
                    "timer_is_running",
                  );
                  expect(read(), trace).toEqual(before);
                  scenarios.add(`実行中の ${name} を拒否`);
                } else {
                  await operation;
                  const after = read();
                  successfulActions.add(name);
                  if (name === "deleteTimer") {
                    expect(after, trace).toBeUndefined();
                    if (before) savedStates.add("deleted");
                  } else {
                    if (!after) throw new Error(trace);
                    expect(
                      after.remaining_seconds,
                      trace,
                    ).toBeGreaterThanOrEqual(0);
                    if (after.expired)
                      expect(after.remaining_seconds, trace).toBe(0);
                    if (after.running) {
                      expect(after.started_at, trace).not.toBeNull();
                      expect(after.expired, trace).toBe(0);
                    } else {
                      expect(after.started_at, trace).toBeNull();
                    }
                    const nextState = savedState(after);
                    if (
                      before?.mode === "alarm" &&
                      name === "adjustTimer(-1)" &&
                      after.remaining_seconds === 0
                    ) {
                      expect(after.target_minutes, trace).toBe(
                        before.target_minutes,
                      );
                      expect(after.running, trace).toBe(0);
                      scenarios.add("短縮停止後の目標を保持");
                    }
                    if (
                      before?.mode === "alarm" &&
                      after.running &&
                      (name.startsWith("adjustTimer") ||
                        (name === "startTimer" && !before.running))
                    ) {
                      const deadline =
                        Date.now() + after.remaining_seconds * 1000;
                      expect(deadline % 86_400_000, trace).toBe(
                        after.target_minutes! * 60_000,
                      );
                      if (
                        first[0] === "adjustTimer(-1)" &&
                        index === 1 &&
                        state === "running" &&
                        elapsed === 1
                      ) {
                        expect(after.remaining_seconds, trace).toBe(58);
                        scenarios.add("短縮停止直後の再開");
                      }
                    }
                    if (
                      name === "updateTimer(target)" &&
                      before?.mode === "alarm" &&
                      before.running
                    ) {
                      expect(after, trace).toMatchObject({
                        running: 1,
                        target_minutes: 2,
                        started_at: new Date(),
                        remaining_seconds: 120 - elapsed - index,
                      });
                      scenarios.add("動作中の目標時刻の更新");
                    }
                    if (before && nextState !== savedState(before))
                      savedStates.add(nextState);
                    if (
                      before?.running &&
                      (name === "stopTimer(saved)" ||
                        name === "stopTimer(stale)")
                    ) {
                      const requestedStart =
                        name === "stopTimer(saved)"
                          ? (initial.started_at ?? epoch)
                          : epoch;
                      if (
                        before.started_at?.getTime() ===
                        requestedStart.getTime()
                      ) {
                        expect(after, trace).toMatchObject({
                          running: 0,
                          expired: 1,
                        });
                        scenarios.add("開始時刻が一致する停止要求で満了");
                      } else {
                        expect(after, trace).toMatchObject({
                          running: 1,
                          expired: 0,
                          started_at: before.started_at,
                          remaining_seconds: before.remaining_seconds,
                        });
                        scenarios.add("古い停止要求から別の実行を保護");
                      }
                    }
                  }
                }
                checked++;
              }
            }
          }
        }
      }
    }
    console.info("タイマー有界検査の到達報告", {
      checked,
      successfulActions: [...successfulActions].sort(),
      savedStates: [...savedStates].sort(),
      scenarios: [...scenarios].sort(),
    });
    expect(checked).toBe(6272);
    expect(successfulActions).toEqual(new Set(actions.map(([name]) => name)));
    expect(savedStates).toEqual(
      new Set([
        "countdown/zero",
        "countdown/stopped",
        "countdown/running",
        "countdown/expired",
        "alarm/zero",
        "alarm/stopped",
        "alarm/running",
        "alarm/expired",
        "deleted",
      ]),
    );
    expect(scenarios).toEqual(
      new Set([
        "削除後の更新を拒否",
        "動作中の目標時刻の更新",
        "短縮停止後の目標を保持",
        "短縮停止直後の再開",
        "実行中の setTimerTime(0) を拒否",
        "実行中の setTimerTime(60) を拒否",
        "実行中の updateTimer(mode) を拒否",
        "開始時刻が一致する停止要求で満了",
        "古い停止要求から別の実行を保護",
      ]),
    );
  } finally {
    vi.useRealTimers();
  }
});
