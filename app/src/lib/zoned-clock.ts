import {
  DAY_MS,
  type LocalDate,
  type LocalTime,
  parseLocalTime,
} from "#lib/calorie-date.ts";
import { pad2 } from "#lib/date-time.ts";

export function calculateWindow(
  windowOffset: number,
  zone: { tzOffsetMinutes: number; timeZone?: string },
  now: Date,
): { start: Date; endExclusive: Date } {
  const clock = createZonedClock(resolveTimeZone(zone));
  const today = clock.toLocalDate(now);
  const boundary = (offset: number) =>
    clock.toUtc(
      { ...today, day: today.day + 1 - offset * 30 },
      { hour: 0, minute: 0 },
    );
  return {
    start: boundary(windowOffset + 1),
    endExclusive: boundary(windowOffset),
  };
}

type ZonedClock = ReturnType<typeof createZonedClock>;

export function offsetTimeZone(offsetMinutes: number): string {
  const minutes = Math.abs(offsetMinutes);
  return `${offsetMinutes < 0 ? "-" : "+"}${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;
}

// pyfltr: allow-comment — 地域名を送らない古い画面と、サーバーが知らない地域名では、操作時点の時差を使う。
export function resolveTimeZone(input: {
  timeZone?: string;
  tzOffsetMinutes: number;
}): string {
  if (input.timeZone !== undefined) {
    try {
      return new Intl.DateTimeFormat("en-US", {
        timeZone: input.timeZone,
      }).resolvedOptions().timeZone;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  return offsetTimeZone(input.tzOffsetMinutes);
}

export function createZonedClock(timeZone: string) {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone,
    calendar: "gregory",
    numberingSystem: "latn",
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });

  function toLocal(instant: number) {
    const parts = Object.fromEntries(
      format
        .formatToParts(instant)
        .map(({ type, value }) => [type, Number(value)]),
    );
    const { year, month, day, hour, minute, second } = parts;
    return {
      date: { year, month, day },
      wall: Date.UTC(year, month - 1, day, hour, minute, second),
    };
  }

  // pyfltr: allow-comment — 2回ある時刻は1回目、存在しない時刻は時計が進んだ分だけ後の時刻にする（ブラウザーのDateと同じ）。
  function toUtc(date: LocalDate, time: LocalTime): Date {
    const wall = Date.UTC(
      date.year,
      date.month - 1,
      date.day,
      time.hour,
      time.minute,
    );
    const candidates = [wall - DAY_MS, wall + DAY_MS].map(
      (instant) => wall - (toLocal(instant).wall - instant),
    );
    return new Date(
      candidates.find((instant) => toLocal(instant).wall === wall) ??
        candidates[0],
    );
  }

  return {
    toUtc,
    toLocalDate: (instant: Date) => toLocal(instant.getTime()).date,
  };
}

// pyfltr: allow-comment — 直前の実行時刻を渡すと、時差が変わる日も含めて1日1回の次の時刻を返す。
export function nextRunAt(
  timeOfDay: string,
  clock: ZonedClock,
  now: Date,
): Date {
  const today = clock.toLocalDate(now);
  const time = parseLocalTime(timeOfDay);
  const candidate = clock.toUtc(today, time);
  return candidate.getTime() > now.getTime()
    ? candidate
    : clock.toUtc({ ...today, day: today.day + 1 }, time);
}
