import { describe, expect, it } from "vitest";

import { DAY_MS } from "#lib/calorie-date.ts";
import { collectDueCalorieAutoRecordRuns } from "./calorie-scheduler";

describe("collectDueCalorieAutoRecordRuns", () => {
  const nextRunAt = new Date("2025-01-01T00:00:00.000Z");
  const rule = { timeOfDay: "09:00", timeZone: "+09:00" };

  it("次回時刻ちょうどの1件を記録し、次回時刻を1日進める", () => {
    expect(collectDueCalorieAutoRecordRuns(nextRunAt, nextRunAt, rule)).toEqual(
      {
        consumedAts: [nextRunAt],
        nextRunAt: new Date(nextRunAt.getTime() + DAY_MS),
      },
    );
  });

  it("複数日が過ぎた場合は1日刻みで全ての時刻を記録し、次回時刻をnowより後へ進める", () => {
    const now = new Date(nextRunAt.getTime() + 2 * DAY_MS + 1);
    expect(collectDueCalorieAutoRecordRuns(nextRunAt, now, rule)).toEqual({
      consumedAts: [0, 1, 2].map(
        (day) => new Date(nextRunAt.getTime() + day * DAY_MS),
      ),
      nextRunAt: new Date(nextRunAt.getTime() + 3 * DAY_MS),
    });
  });

  it.each([
    [
      "夏時間の開始後も同じ現地の時刻にする",
      "America/New_York",
      "08:00",
      ["2026-03-07T13:00Z", "2026-03-08T12:00Z", "2026-03-09T12:00Z"],
    ],
    [
      "夏時間の終了後も同じ現地の時刻にする",
      "America/New_York",
      "08:00",
      ["2026-10-31T12:00Z", "2026-11-01T13:00Z", "2026-11-02T13:00Z"],
    ],
    [
      "存在しない時刻の日も1件にし、翌日は元の時刻へ戻す",
      "America/New_York",
      "02:30",
      ["2026-03-07T07:30Z", "2026-03-08T07:30Z", "2026-03-09T06:30Z"],
    ],
    [
      "2回ある時刻の日も1件にする",
      "America/New_York",
      "01:30",
      ["2026-10-31T05:30Z", "2026-11-01T05:30Z", "2026-11-02T06:30Z"],
    ],
    [
      "切り替えが日付をまたいでも、どの日も欠かさない",
      "America/Nuuk",
      "23:30",
      ["2026-03-28T01:30Z", "2026-03-29T01:30Z", "2026-03-30T00:30Z"],
    ],
  ])("%s", (_, timeZone, timeOfDay, expected) => {
    const runs = expected.map((value) => new Date(value));
    expect(
      collectDueCalorieAutoRecordRuns(runs[0], runs[1], {
        timeOfDay,
        timeZone,
      }),
    ).toEqual({ consumedAts: runs.slice(0, 2), nextRunAt: runs[2] });
  });
});
