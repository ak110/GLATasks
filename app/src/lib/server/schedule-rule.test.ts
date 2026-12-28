import { rrulestr } from "rrule";
import { describe, expect, it } from "vitest";

import {
  buildRrule,
  defaultRecurrence,
} from "#lib/components/schedules/recurrence-form.ts";
import {
  listOccurrences,
  parseScheduleRule,
  ruleForCreation,
} from "./schedule-rule";
import { CreateScheduleSchema, UpdateScheduleSchema } from "./schedule-schemas";

const OFFSET_MS = 9 * 3600_000;
const FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const;
const WEEKDAY_SETS = [[], ["MO"], ["SU", "WE"], ["FR", "MO", "TU"]];

function occurrences(
  rrule: string,
  after: string,
  now: string,
  includeAfter = false,
) {
  const rule = parseScheduleRule(rrule);
  if (!rule) throw new Error(`読み取れないルール: ${rrule}`);
  return listOccurrences(
    rule,
    new Date(after),
    new Date(now),
    includeAfter,
  ).map((date) => date.toISOString());
}

// pyfltr: allow-comment — rruleを、日本時間の壁時計の時刻をUTCとして渡し、独立した計算の期待値に使う。
function expectedOccurrences(rrule: string, after: string, now: string) {
  const wall = rrule
    .replace(/DTSTART;TZID=Asia\/Tokyo:(\S+)/, "DTSTART:$1Z")
    .replace(
      /(\d{4})(\d{2})(\d{2})T145959Z/,
      (_match, year, month, day) => `${year}${month}${day}T235959Z`,
    );
  const toWall = (iso: string) => new Date(Date.parse(iso) + OFFSET_MS);
  return rrulestr(wall)
    .between(toWall(after), toWall(now), true)
    .filter((date) => date.getTime() !== toWall(after).getTime())
    .map((date) => new Date(date.getTime() - OFFSET_MS).toISOString());
}

function* rulesFromForm() {
  const starts = [
    { year: 2024, month: 1, day: 31 },
    { year: 2024, month: 2, day: 29 },
    { year: 2024, month: 12, day: 26 },
  ];
  const ends = [
    { endCondition: "never", count: 1, untilDateStr: "" },
    { endCondition: "count", count: 1, untilDateStr: "" },
    { endCondition: "count", count: 7, untilDateStr: "" },
    { endCondition: "until", count: 1, untilDateStr: "2025-03-31" },
  ] as const;
  for (const start of starts)
    for (const end of ends)
      for (const interval of [1, 2, 5])
        for (const freq of FREQUENCIES)
          for (const [index, selectedWeekdays] of WEEKDAY_SETS.entries())
            yield buildRrule(
              {
                freq,
                interval,
                selectedWeekdays,
                monthDay: [1, 29, 30, 31][index]!,
                yearMonth: [1, 2, 4, 12][index]!,
                timeStr: ["00:00", "08:59", "09:00", "23:59"][index]!,
                ...end,
              },
              start,
            );
}

describe("定期TODOの新規登録", () => {
  it.each([
    ["2026-12-28T08:59:59+09:00", "2026-12-28"],
    ["2026-12-28T09:00:00+09:00", "2026-12-28"],
    ["2026-12-28T10:00:00+09:00", "2026-12-29"],
    ["2026-12-29T00:01:00+09:00", "2026-12-29"],
  ])("%sに保存した毎朝9時の1回分を%sに生成する", (created, date) => {
    const rrule = buildRrule(
      {
        ...defaultRecurrence(),
        freq: "DAILY",
        endCondition: "count",
        count: 1,
      },
      { year: 2026, month: 12, day: 28 },
    );
    const saved = ruleForCreation(rrule, new Date(created));
    expect(occurrences(saved, created, "2027-01-01T00:00:00Z", true)).toEqual([
      `${date}T00:00:00.000Z`,
    ]);
  });

  it.each([
    ["FREQ=DAILY;INTERVAL=2", "2026-12-30", "2027-01-01"],
    ["FREQ=WEEKLY;INTERVAL=2", "2027-01-11", "2027-01-25"],
    ["FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE", "2026-12-30", "2027-01-11"],
    ["FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=28", "2027-02-28", "2027-04-28"],
    ["FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=28", "2027-12-28", "2028-12-28"],
  ])("%sの周期と曜日を保って2回分生成する", (rule, first, second) => {
    const created = "2026-12-28T10:00:00+09:00";
    const saved = ruleForCreation(
      `DTSTART;TZID=Asia/Tokyo:20261228T090000\nRRULE:${rule};COUNT=2`,
      new Date(created),
    );
    expect(occurrences(saved, created, "2030-01-01T00:00:00Z", true)).toEqual([
      `${first}T00:00:00.000Z`,
      `${second}T00:00:00.000Z`,
    ]);
  });
});

describe("listOccurrences", () => {
  it("画面で作れるルールの発火時刻が、rruleで起点から数えた時刻と一致する", () => {
    const windows = [
      ["2023-12-01T00:00:00.000Z", "2024-06-01T00:00:00.000Z"],
      ["2024-12-31T14:59:00.000Z", "2025-05-01T00:00:00.000Z"],
      ["2025-03-30T15:00:00.000Z", "2029-03-02T00:00:00.000Z"],
    ] as const;
    let compared = 0;
    for (const rrule of rulesFromForm())
      for (const [after, now] of windows) {
        const expected = expectedOccurrences(rrule, after, now);
        expect(occurrences(rrule, after, now), rrule).toEqual(expected);
        compared += expected.length;
      }
    expect(compared).toBeGreaterThan(10_000);
  });

  it("前回の発火時刻ちょうどの回は、指定した時だけ含める", () => {
    const rrule = "DTSTART;TZID=Asia/Tokyo:20260101T090000\nRRULE:FREQ=DAILY";
    const at = "2026-03-01T00:00:00.000Z";
    expect(occurrences(rrule, at, at, true)).toEqual([at]);
    expect(occurrences(rrule, at, at, false)).toEqual([]);
  });

  it("一度も成立しない日付のルールは、発火せずに終わる", () => {
    const rrule =
      "DTSTART;TZID=Asia/Tokyo:20260101T090000\nRRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30";
    expect(
      occurrences(rrule, "2026-01-01T00:00:00Z", "2036-01-01T00:00:00Z"),
    ).toEqual([]);
  });
});

describe("定期TODOの保存で受け付けるルール", () => {
  const accepts = (rrule: string) => {
    const created = CreateScheduleSchema.safeParse({
      listId: 1,
      title: "家事",
      rrule,
    }).success;
    expect(
      UpdateScheduleSchema.safeParse({ scheduleId: 1, rrule }).success,
    ).toBe(created);
    return created;
  };
  const withStart = (start: string, rule: string) =>
    `DTSTART;TZID=Asia/Tokyo:${start}\nRRULE:${rule}`;

  it("画面で作れるルールを受け付ける", () => {
    for (const rrule of rulesFromForm())
      expect(accepts(rrule), rrule).toBe(true);
  });

  it.each([
    ["19710101T000000", true],
    ["20371231T235900", true],
    ["19701231T235900", false],
    ["20380101T000000", false],
    ["00010101T000000", false],
    ["20260230T000000", false],
  ])("起点%sを受け付けるか: %s", (start, accepted) => {
    expect(accepts(withStart(start, "FREQ=DAILY"))).toBe(accepted);
  });

  it.each([
    "FREQ=HOURLY",
    "FREQ=MINUTELY",
    "FREQ=SECONDLY",
    "FREQ=DAILY;BYHOUR=1,2;BYMINUTE=1,2",
    "FREQ=DAILY;INTERVAL=0",
    "FREQ=DAILY;INTERVAL=-1",
    "FREQ=DAILY;COUNT=0",
    "FREQ=MONTHLY;BYMONTHDAY=null",
    "FREQ=YEARLY;BYMONTH=null;BYMONTHDAY=1",
    "FREQ=DAILY\nRRULE:FREQ=SECONDLY",
    "FREQ=DAILY\nRDATE:20260101T000000Z",
    "INTERVAL=1",
  ])("画面で作れないルールを断る: %s", (rule) => {
    expect(accepts(withStart("20260101T000000", rule))).toBe(false);
  });
});
