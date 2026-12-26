import { describe, expect, it } from "vitest";

import { parseLocalDate, parseLocalTime } from "#lib/calorie-date.ts";
import {
  createZonedClock,
  nextRunAt,
  resolveTimeZone,
} from "#lib/zoned-clock.ts";

describe("地域のタイムゾーンでの日時の変換", () => {
  it.each([
    ["Asia/Tokyo", "2026/01/01", "00:00", "2025-12-31T15:00:00.000Z"],
    ["-03:30", "2026/01/01", "00:00", "2026-01-01T03:30:00.000Z"],
    ["America/New_York", "2026/01/15", "08:00", "2026-01-15T13:00:00.000Z"],
    ["America/New_York", "2026/07/15", "08:00", "2026-07-15T12:00:00.000Z"],
    // pyfltr: allow-comment — 存在しない時刻は時計が進んだ分だけ後、2回ある時刻は1回目にする。
    ["America/New_York", "2026/03/08", "02:30", "2026-03-08T07:30:00.000Z"],
    ["America/New_York", "2026/11/01", "01:30", "2026-11-01T05:30:00.000Z"],
    ["America/New_York", "2026/11/01", "02:00", "2026-11-01T07:00:00.000Z"],
    ["Australia/Lord_Howe", "2026/10/04", "02:15", "2026-10-03T15:45:00.000Z"],
  ])("%sの%s %sをUTCへ変換する", (timeZone, date, time, expected) => {
    expect(
      createZonedClock(timeZone)
        .toUtc(parseLocalDate(date), parseLocalTime(time))
        .toISOString(),
    ).toBe(expected);
  });

  it("指定時刻ちょうどの設定は翌日へ進め、直前なら当日へ置く", () => {
    const clock = createZonedClock("+09:00");
    expect(
      nextRunAt(
        "08:00",
        clock,
        new Date("2026-08-31T22:59:59.999Z"),
      ).toISOString(),
    ).toBe("2026-08-31T23:00:00.000Z");
    expect(
      nextRunAt(
        "08:00",
        clock,
        new Date("2026-08-31T23:00:00.000Z"),
      ).toISOString(),
    ).toBe("2026-09-01T23:00:00.000Z");
  });

  it("地域名が無いか、扱えない地域名なら、送られた時差で動く", () => {
    const tzOffsetMinutes = -210;
    expect(resolveTimeZone({ timeZone: "Asia/Tokyo", tzOffsetMinutes })).toBe(
      "Asia/Tokyo",
    );
    expect(resolveTimeZone({ tzOffsetMinutes })).toBe("-03:30");
    expect(resolveTimeZone({ timeZone: "Etc/Unknown", tzOffsetMinutes })).toBe(
      "-03:30",
    );
  });
});
