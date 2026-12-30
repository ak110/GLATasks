import { expect, it } from "vitest";
import type { TimerInfo } from "#lib/types.ts";
import {
  syncAlarms,
  advanceAlarm,
  continuesNotification,
  type AlarmRun,
} from "./alarm-run.ts";

const timer = {
  id: 1,
  name: "作業",
  mode: "countdown",
  targetMinutes: null,
  baseSeconds: 2,
  adjustMinutes: 1,
  ephemeral: false,
  sortOrder: 0,
  runNumber: 2,
  startedHere: true,
  startedAt: new Date(0).toISOString(),
  running: true,
  expired: false,
  remainingSeconds: 2,
  ringSeconds: 1,
} satisfies TimerInfo;
const expired = {
  ...timer,
  running: false,
  expired: true,
  startedAt: null,
  remainingSeconds: 0,
};
const old = { ...expired, runNumber: 1 };
const other = { ...timer, id: 2, remainingSeconds: 90 };
const extended = { ...timer, remainingSeconds: 60 };

it("満了監視: 通信と一覧の順にかかわらず、確実な満了後だけ一度通知する", () => {
  const reached = new Set<string>();
  let count = 0;
  function check(
    offset: number,
    lowerBound: number,
    connection: string,
    arrival: string,
    row: TimerInfo,
    reverse: boolean,
    dismiss: boolean,
  ) {
    const clock = { now: 0, offset, lowerBound };
    let runs: AlarmRun[] = [];
    let notifications = 0;
    const trace = JSON.stringify({
      clock,
      connection,
      arrival,
      row,
      reverse,
      dismiss,
    });
    const current = () => runs.find((r) => r.timer.id === timer.id);
    function apply(next: AlarmRun[]) {
      const previous = current();
      runs = next;
      const run = current();
      if (!run) return;
      reached.add(run.kind);
      if (
        run.kind === "notifying" &&
        !(previous && continuesNotification(previous, run))
      ) {
        notifications++;
        if (!run.timer.expired)
          expect(clock.now + lowerBound, trace).toBeGreaterThanOrEqual(2000);
      }
    }
    function receive(item?: TimerInfo) {
      const list = item ? [item, other] : [other];
      apply(
        syncAlarms(
          runs,
          reverse && runs.length > 0 ? list.reverse() : list,
          new Date(clock.now + lowerBound).toISOString(),
          clock.now,
          clock,
        ),
      );
    }
    function advance() {
      apply(
        runs.map((r) => (r.timer.id === timer.id ? advanceAlarm(r, clock) : r)),
      );
    }
    receive(timer);
    expect(current(), trace).toMatchObject({
      kind: "reserved",
      due: 2000 - offset,
    });
    clock.now = 2000 - offset;
    if (arrival === "before") receive(row);
    if (current()?.kind === "reserved") advance();
    if (arrival === "during") receive(row);
    if (current()?.kind === "checking") {
      if (connection === "response") {
        clock.now += 100;
        receive(clock.now + lowerBound >= 2000 ? expired : timer);
      } else {
        if (connection === "timeout") {
          expect(current(), trace).toMatchObject({ due: clock.now + 1000 });
          clock.now += 1000;
        } else if (connection === "error") clock.now += 10;
        advance();
      }
    }
    if (arrival === "after") receive(row);
    const pending = current();
    if (pending?.kind === "reserved") {
      expect(notifications, trace).toBe(0);
      clock.now = 2000 - lowerBound;
      expect(pending.due, trace).toBeLessThanOrEqual(clock.now);
      advance();
      advance();
    }
    expect(current()?.kind, trace).toBe("notifying");
    if (dismiss) advance();
    receive(old);

    const saved = runs;
    const expected = dismiss ? "dismissed" : "notifying";
    const local = current();
    if (local && !local.timer.expired) {
      receive(extended);
      expect(current(), trace).toMatchObject({
        kind: "reserved",
        due: 60000 - offset,
      });
      receive(extended);
      expect(current(), trace).toMatchObject({
        kind: "reserved",
        due: 60000 - offset,
      });
      runs = saved;
      reached.add("extended");
    }
    receive({ ...expired, name: "改名" });
    receive(expired);
    receive(timer);
    expect(current()?.kind, trace).toBe(expected);
    expect(notifications, trace).toBe(1);
    const confirmed = runs;
    receive({ ...timer, runNumber: 3 });
    receive(expired);
    expect(current(), trace).toMatchObject({
      kind: "reserved",
      timer: { runNumber: 3 },
    });
    for (const stop of [undefined, { ...expired, expired: false }]) {
      runs = confirmed;
      receive(stop);
      expect(current(), trace).toBeUndefined();
    }
  }
  for (const [offset, lowerBound] of [
    [0, 0],
    [500, 0],
    [-500, -1000],
    [1000, -1000],
  ] as const)
    for (const connection of [
      "paused",
      "error",
      "timeout",
      "response",
    ] as const)
      for (const arrival of ["before", "during", "after"] as const)
        for (const row of [timer, old, expired])
          for (const reverse of [true, false])
            for (const dismiss of [true, false]) {
              check(
                offset,
                lowerBound,
                connection,
                arrival,
                row,
                reverse,
                dismiss,
              );
              count++;
            }
  expect([...reached].sort()).toEqual([
    "checking",
    "dismissed",
    "extended",
    "notifying",
    "reserved",
  ]);
  expect(count).toBe(576);
  console.info("満了監視の到達報告", count, [...reached]);
});

it("時刻補正前から監視していた予約は5分を過ぎても保持し、古い一覧から新設しない", () => {
  const clock = { now: 0, offset: 0, lowerBound: 0 };
  const long = { ...timer, remainingSeconds: 600 };
  const runs = syncAlarms([], [long], timer.startedAt, 0, clock);
  clock.now = 301000;
  clock.offset = 100;
  expect(
    syncAlarms(runs, [other, long], timer.startedAt, 0, clock),
  ).toMatchObject([{ kind: "reserved", due: 599900 }]);
});

it("別タブの変更が予約と通信失敗に割り込んでも古い期限を使わない", () => {
  const reached = new Set<string>();
  let count = 0;
  for (const [offset, lowerBound] of [
    [0, 0],
    [500, -500],
  ] as const)
    for (const stage of [
      "reserved",
      "checking",
      "notifying",
      "dismissed",
    ] as const)
      for (const action of ["extend", "restart", "stop", "delete"] as const)
        for (const delayed of [false, true])
          for (const reverse of [false, true]) {
            const clock = { now: 0, offset, lowerBound };
            let runs: AlarmRun[] = [];
            let notices = 0;
            const current = () => runs.find((r) => r.timer.id === timer.id);
            const trace = JSON.stringify({
              offset,
              lowerBound,
              stage,
              action,
              delayed,
              reverse,
            });
            function apply(next: AlarmRun[]) {
              const prev = current();
              runs = next;
              const run = current();
              if (
                run?.kind === "notifying" &&
                !(prev && continuesNotification(prev, run))
              )
                notices++;
            }
            function receive(row?: TimerInfo) {
              const list = row ? [row, other] : [other];
              apply(
                syncAlarms(
                  runs,
                  reverse && runs.length ? list.reverse() : list,
                  new Date(clock.now + lowerBound).toISOString(),
                  clock.now,
                  clock,
                ),
              );
            }
            function fire() {
              const run = current();
              if (!run || !("due" in run)) throw new Error(trace);
              if (run.kind === "reserved" || delayed) clock.now = run.due;
              apply(
                runs.map((r) => (r === run ? advanceAlarm(run, clock) : r)),
              );
            }
            function finish() {
              fire();
              fire();
              if (current()?.kind === "reserved") {
                fire();
                fire();
              }
              expect(current()?.kind, trace).toBe("notifying");
            }
            receive(timer);
            if (stage === "checking") fire();
            if (stage === "notifying" || stage === "dismissed") {
              finish();
              if (stage === "dismissed")
                apply(
                  runs.map((r) =>
                    r === current() ? advanceAlarm(r, clock) : r,
                  ),
                );
            }
            expect(current()?.kind, trace).toBe(stage);
            const expected =
              stage === "reserved" || stage === "checking" ? 0 : 1;
            const next =
              action === "extend"
                ? extended
                : action === "restart"
                  ? { ...extended, runNumber: 3 }
                  : action === "stop"
                    ? { ...expired, expired: false }
                    : undefined;
            receive(next);
            clock.now = Math.max(clock.now, 2000 - lowerBound);
            receive(next);
            expect(notices, trace).toBe(expected);
            if (next?.running) {
              expect(current(), trace).toMatchObject({
                kind: "reserved",
                due: 60000 - offset,
              });
              finish();
              expect(clock.now + lowerBound, trace).toBeGreaterThanOrEqual(
                60000,
              );
              expect(clock.now + lowerBound, trace).toBeLessThanOrEqual(61000);
              receive({ ...expired, runNumber: next.runNumber });
              expect(notices, trace).toBe(expected + 1);
            } else expect(current(), trace).toBeUndefined();
            reached.add(stage + ":" + action);
            count++;
          }
  expect(count).toBe(128);
  expect(reached.size).toBe(16);
  console.info("満了監視の割り込み", count, [...reached]);
});

it("同じ期限のまま開始時刻だけ調整された実行は閉じた後に鳴らない", () => {
  const clock = { now: 0, offset: 500, lowerBound: 0 };
  const [reserved] = syncAlarms([], [timer], timer.startedAt, 0, clock);
  clock.now = 1500;
  const checking = advanceAlarm(reserved, clock);
  clock.now = 2500;
  const dismissed = advanceAlarm(advanceAlarm(checking, clock), clock);
  expect(dismissed.kind).toBe("dismissed");
  const adjusted = {
    ...timer,
    startedAt: new Date(1000).toISOString(),
    remainingSeconds: 1,
  };
  const arriving = syncAlarms(
    [dismissed],
    [adjusted],
    new Date(1500).toISOString(),
    2500,
    { ...clock, lowerBound: -1000 },
  );
  expect(
    syncAlarms(
      arriving,
      [expired],
      new Date(3000).toISOString(),
      3000,
      clock,
    )[0].kind,
  ).toBe("dismissed");
});
