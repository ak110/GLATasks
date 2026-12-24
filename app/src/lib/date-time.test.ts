import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatLocalMinute,
  getUtcOffsetMinutes,
  pad2,
  SCHEDULE_TIMEZONE,
  SCHEDULE_UTC_OFFSET_MS,
  utcOffsetMinutesAt,
} from "./date-time.ts";

describe("日時の共有定義", () => {
  it("ブラウザの時差をAPIの符号で返す", () => {
    const now = new Date();
    const localAsUtc = Date.UTC(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      now.getHours(),
      now.getMinutes(),
    );
    const utc = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      now.getUTCHours(),
      now.getUTCMinutes(),
    );
    expect(getUtcOffsetMinutes()).toBeCloseTo((localAsUtc - utc) / 60000, 10);
  });
  it("ローカルの分単位表示とCSVの日時形式をそろえる", () => {
    const value = new Date(2026, 0, 2, 3, 4);
    expect(formatLocalMinute(value)).toBe("2026/01/02 03:04");
    expect(formatLocalMinute(value.toISOString())).toBe("2026/01/02 03:04");
    expect(pad2(9)).toBe("09");
    expect(SCHEDULE_TIMEZONE).toBe("Asia/Tokyo");
    expect(SCHEDULE_UTC_OFFSET_MS).toBe(9 * 3600 * 1000);
  });
});

describe("現地の日時での時差", () => {
  afterEach(() => vi.unstubAllEnvs());

  const summer = "2026-07-15T12:00:00Z";
  it("UTCでは、保存して読み直しても変わらない0にする", () => {
    vi.stubEnv("TZ", "UTC");
    expect(getUtcOffsetMinutes()).toBe(0);
    expect(utcOffsetMinutesAt("2026/07/15 12:00", new Date(summer))).toBe(0);
  });

  it.each([
    [
      "今が夏時間でも、冬の日時は冬の時差にする",
      "2026/01/15 08:00",
      summer,
      -300,
    ],
    [
      "今が夏時間なら、夏の日時は夏の時差にする",
      "2026/07/01 08:00",
      summer,
      -240,
    ],
    [
      "存在しない時刻は、時計が進んだ分だけ後になる時差にする",
      "2026/03/08 02:30",
      summer,
      -300,
    ],
    [
      "2回ある時刻は1回目にする",
      "2026/11/01 01:30",
      "2026-01-15T12:00:00Z",
      -240,
    ],
    [
      "2回ある時刻の2回目の記録は、2回目のままにする",
      "2026/11/01 01:30",
      "2026-11-01T06:30:00Z",
      -300,
    ],
    [
      "2回ある時刻の1回目の記録は、1回目のままにする",
      "2026/11/01 01:30",
      "2026-11-01T05:30:00Z",
      -240,
    ],
  ])("%s", (_, value, near, expected) => {
    vi.stubEnv("TZ", "America/New_York");
    expect(utcOffsetMinutesAt(value, new Date(near))).toBe(expected);
  });
});
