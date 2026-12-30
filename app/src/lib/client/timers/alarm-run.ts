import type { TimerInfo } from "#lib/types.ts";
import { calcTimerRemainingMs } from "#lib/timer-utils.ts";

type Clock = { now: number; offset: number; lowerBound: number };
export type AlarmRun = { timer: TimerInfo } & (
  | { kind: "reserved" | "checking"; due: number; serverTime: string }
  | { kind: "notifying"; source: "local" | "confirmed" | "initial" }
  | { kind: "dismissed" }
);

function reserve(
  timer: TimerInfo,
  serverTime: string,
  clock: Clock,
  minimum = 0,
): AlarmRun {
  const delay = calcTimerRemainingMs(timer, clock.offset, clock.now) || minimum;
  return { kind: "reserved", timer, serverTime, due: clock.now + delay };
}

function finish(
  timer: TimerInfo,
  serverTime: string,
  clock: Clock,
  source: "local" | "confirmed",
): AlarmRun {
  const remaining = calcTimerRemainingMs(timer, clock.lowerBound, clock.now);
  return remaining > 0
    ? reserve(timer, serverTime, clock, remaining)
    : { kind: "notifying", timer, source };
}

export function advanceAlarm(run: AlarmRun, clock: Clock): AlarmRun {
  switch (run.kind) {
    case "reserved":
      return { ...run, kind: "checking", due: clock.now + 1000 };
    case "checking":
      return finish(run.timer, run.serverTime, clock, "local");
    case "notifying":
      return { timer: run.timer, kind: "dismissed" };
    case "dismissed":
      return run;
  }
}

function deadline(timer: TimerInfo) {
  return timer.startedAt
    ? Date.parse(timer.startedAt) + timer.remainingSeconds * 1000
    : undefined;
}

export function syncAlarms(
  runs: AlarmRun[],
  timers: TimerInfo[],
  serverTime: string,
  updatedAt: number,
  clock: Clock,
): AlarmRun[] {
  const next: AlarmRun[] = [];
  for (const timer of timers) {
    const run = runs.find((item) => item.timer.id === timer.id);
    if (run && timer.runNumber < run.timer.runNumber) {
      next.push(run);
      continue;
    }
    if (
      run &&
      timer.runNumber === run.timer.runNumber &&
      run.timer.expired &&
      timer.running
    ) {
      next.push(run);
      continue;
    }
    const same =
      run &&
      run.timer.runNumber === timer.runNumber &&
      (timer.expired ||
        (timer.running &&
          (timer.startedAt === run.timer.startedAt ||
            deadline(timer) === deadline(run.timer))));
    if (!same) {
      if (clock.now - updatedAt > 300000) continue;
      if (timer.running) next.push(reserve(timer, serverTime, clock));
      else if (timer.expired && timer.startedHere)
        next.push({ kind: "notifying", timer, source: "initial" });
      continue;
    }
    if (run.kind === "notifying" || run.kind === "dismissed") {
      if (
        timer.running &&
        timer.startedAt === run.timer.startedAt &&
        timer.remainingSeconds > run.timer.remainingSeconds &&
        calcTimerRemainingMs(timer, clock.lowerBound, clock.now) > 0
      ) {
        next.push(reserve(timer, serverTime, clock));
      } else {
        next.push(
          timer.expired && !run.timer.expired
            ? { ...run, timer }
            : timer.name === run.timer.name
              ? run
              : { ...run, timer: { ...run.timer, name: timer.name } },
        );
      }
    } else if (timer.expired) {
      next.push({
        kind: "notifying",
        timer: { ...timer, startedAt: run.timer.startedAt },
        source: "confirmed",
      });
    } else if (
      run.kind === "checking" &&
      timer.remainingSeconds === run.timer.remainingSeconds
    ) {
      next.push(
        serverTime === run.serverTime
          ? run
          : finish(timer, serverTime, clock, "confirmed"),
      );
    } else {
      next.push(reserve(timer, serverTime, clock));
    }
  }
  return next;
}

export function continuesNotification(a: AlarmRun, b: AlarmRun): boolean {
  return (
    a.kind === "notifying" &&
    b.kind === "notifying" &&
    a.timer.id === b.timer.id &&
    a.timer.runNumber === b.timer.runNumber
  );
}
