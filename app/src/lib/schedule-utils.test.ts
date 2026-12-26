import { describe, expect, it } from "vitest";
import { describeSchedule } from "./schedule-utils";

const DTSTART = "DTSTART;TZID=Asia/Tokyo:20260708T090000";

describe("describeSchedule", () => {
  it("毎日の要約文を生成する", () => {
    const rrule = `${DTSTART}\nRRULE:FREQ=DAILY;INTERVAL=1`;
    expect(describeSchedule(rrule)).toBe("毎日");
  });

  it("N日ごとの要約文を生成する", () => {
    const rrule = `${DTSTART}\nRRULE:FREQ=DAILY;INTERVAL=3`;
    expect(describeSchedule(rrule)).toBe("3日ごと");
  });

  it("毎週N曜日の要約文を生成する", () => {
    const rrule = `${DTSTART}\nRRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=MO`;
    expect(describeSchedule(rrule)).toBe("毎週月曜日");
  });

  it("毎週複数曜日の要約文を生成する", () => {
    const rrule = `${DTSTART}\nRRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE,FR`;
    expect(describeSchedule(rrule)).toBe("毎週月曜日・水曜日・金曜日");
  });

  it("曜日を指定しないN週間ごとのルールに起点の日の曜日を表示する", () => {
    const rrule = `${DTSTART}\nRRULE:FREQ=WEEKLY;INTERVAL=2`;
    expect(describeSchedule(rrule)).toBe("2週間ごとの水曜日");
  });

  it("曜日を指定しない毎週のルールに起点の日の曜日を表示する", () => {
    const rrule = `${DTSTART}\nRRULE:FREQ=WEEKLY;INTERVAL=1`;
    expect(describeSchedule(rrule)).toBe("毎週水曜日");
  });

  it("日本時間の未明に始まる毎週のルールに日本の曜日を表示する", () => {
    const rrule =
      "DTSTART;TZID=Asia/Tokyo:20261227T003000\nRRULE:FREQ=WEEKLY;INTERVAL=1";
    expect(describeSchedule(rrule)).toBe("毎週日曜日");
  });

  it("曜日でなく日で決まる週次ルールには曜日を付けない", () => {
    const rrule = `${DTSTART}\nRRULE:FREQ=WEEKLY;INTERVAL=1;BYMONTHDAY=15`;
    expect(describeSchedule(rrule)).toBe("毎週");
  });

  it("2週間ごとの月曜の要約文を生成する", () => {
    const rrule = `${DTSTART}\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO`;
    expect(describeSchedule(rrule)).toBe("2週間ごとの月曜日");
  });

  it("毎月N日の要約文を生成する", () => {
    const rrule = `${DTSTART}\nRRULE:FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=15`;
    expect(describeSchedule(rrule)).toBe("毎月15日");
  });

  it("2か月ごとの15日の要約文を生成する", () => {
    const rrule = `${DTSTART}\nRRULE:FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=15`;
    expect(describeSchedule(rrule)).toBe("2か月ごとの15日");
  });

  it("毎月第N曜日目の要約文を生成する", () => {
    const rrule = `${DTSTART}\nRRULE:FREQ=MONTHLY;INTERVAL=1;BYDAY=+2MO`;
    expect(describeSchedule(rrule)).toBe("毎月第2月曜日");
  });

  it("2か月ごとの第2月曜日を月間隔も含めて表示する", () => {
    const rrule = `${DTSTART}\nRRULE:FREQ=MONTHLY;INTERVAL=2;BYDAY=+2MO`;
    expect(describeSchedule(rrule)).toBe("2か月ごとの第2月曜日");
  });

  it("毎年の要約文を生成する", () => {
    const rrule = `${DTSTART}\nRRULE:FREQ=YEARLY;INTERVAL=1;BYMONTH=1;BYMONTHDAY=1`;
    expect(describeSchedule(rrule)).toBe("毎年1月1日");
  });

  it("2年ごとの3月15日の要約文を生成する", () => {
    const rrule = `${DTSTART}\nRRULE:FREQ=YEARLY;INTERVAL=2;BYMONTH=3;BYMONTHDAY=15`;
    expect(describeSchedule(rrule)).toBe("2年ごとの3月15日");
  });
});
