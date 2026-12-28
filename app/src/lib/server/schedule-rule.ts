/**
 * @fileoverview 定期TODOの繰り返しルールの検証と、発火時刻の計算
 *
 * pyfltr: allow-comment — `rrule`の`between`・`before`は起点から全ての回を同期処理で数え直し、起点の古さや頻度に応じてサーバー全体を止める。
 * ここでは画面で作れるルールだけを受け付け、求める期間の回だけを計算する。
 * 時刻は、日本時間の壁時計の時刻をUTCの成分に持つミリ秒で扱うため、プロセスの時刻帯に依存しない。
 */

import { SCHEDULE_UTC_OFFSET_MS } from "#lib/date-time.ts";
import {
  STORABLE_MAX_LOCAL_YEAR,
  STORABLE_MIN_LOCAL_YEAR,
} from "#lib/schemas.ts";

const DAY_MS = 86_400_000;
const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
// pyfltr: allow-comment — 画面が作る最長のルールより長い入力は、読み取りにも時間をかけない。
const MAX_RULE_LENGTH = 300;

const FREQUENCY_KEYS: Record<string, string[]> = {
  DAILY: [],
  WEEKLY: ["BYDAY"],
  MONTHLY: ["BYMONTHDAY"],
  YEARLY: ["BYMONTH", "BYMONTHDAY"],
};

interface ScheduleRule {
  start: number;
  interval: number;
  count: number;
  until: number;
  pattern:
    | { unit: "day"; days: number; offsets: number[] }
    | { unit: "month"; months: number; firstMonth: number; day: number };
}

function parseDateTime(value: string): number | undefined {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(value);
  if (!match) return undefined;
  const [, year, month, day, hour, minute, second] = match;
  const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}.000Z`;
  const time = Date.parse(iso);
  return !Number.isNaN(time) && new Date(time).toISOString() === iso
    ? time
    : undefined;
}

function parsePositiveInteger(
  value: string | undefined,
  fallback: number,
  max = Number.MAX_SAFE_INTEGER,
): number | undefined {
  if (value === undefined) return fallback;
  const parsed = /^\d+$/.test(value) ? Number(value) : 0;
  return parsed >= 1 && parsed <= max ? parsed : undefined;
}

function weekdayOf(time: number): number {
  return (new Date(time).getUTCDay() + 6) % 7;
}

export function parseScheduleRule(rrule: string): ScheduleRule | undefined {
  if (rrule.length > MAX_RULE_LENGTH) return undefined;
  const match = /^DTSTART;TZID=Asia\/Tokyo:(\S+)\nRRULE:(\S+)$/.exec(rrule);
  if (!match) return undefined;

  const start = parseDateTime(match[1]!);
  if (start === undefined) return undefined;
  const startDate = new Date(start);
  const startYear = startDate.getUTCFullYear();
  if (
    startYear < STORABLE_MIN_LOCAL_YEAR ||
    startYear > STORABLE_MAX_LOCAL_YEAR
  )
    return undefined;

  const parts = new Map<string, string>();
  for (const part of match[2]!.split(";")) {
    const [key, value, ...rest] = part.split("=");
    if (!key || !value || rest.length > 0 || parts.has(key)) return undefined;
    parts.set(key, value);
  }
  const frequency = parts.get("FREQ") ?? "";
  if (!Object.hasOwn(FREQUENCY_KEYS, frequency)) return undefined;
  const allowed = [
    "FREQ",
    "INTERVAL",
    "COUNT",
    "UNTIL",
    ...FREQUENCY_KEYS[frequency]!,
  ];
  if ([...parts.keys()].some((key) => !allowed.includes(key))) return undefined;

  const interval = parsePositiveInteger(parts.get("INTERVAL"), 1);
  const count = parsePositiveInteger(parts.get("COUNT"), Infinity);
  if (interval === undefined || count === undefined) return undefined;

  let until = Infinity;
  const untilText = parts.get("UNTIL");
  if (untilText !== undefined) {
    const utc = untilText.endsWith("Z")
      ? parseDateTime(untilText.slice(0, -1))
      : undefined;
    if (utc === undefined) return undefined;
    until = utc + SCHEDULE_UTC_OFFSET_MS;
  }
  const common = { start, interval, count, until };

  if (frequency === "DAILY")
    return { ...common, pattern: { unit: "day", days: 1, offsets: [0] } };

  if (frequency === "WEEKLY") {
    const selected = parts.get("BYDAY")?.split(",") ?? [
      WEEKDAYS[weekdayOf(start)]!,
    ];
    if (selected.some((day) => !WEEKDAYS.includes(day))) return undefined;
    const offsets = WEEKDAYS.flatMap((day, index) =>
      selected.includes(day) ? [index] : [],
    );
    return { ...common, pattern: { unit: "day", days: 7, offsets } };
  }

  const day = parsePositiveInteger(
    parts.get("BYMONTHDAY"),
    startDate.getUTCDate(),
    31,
  );
  const startMonth = startDate.getUTCMonth() + 1;
  const month = parsePositiveInteger(parts.get("BYMONTH"), startMonth, 12);
  if (day === undefined || month === undefined) return undefined;
  if (
    frequency === "YEARLY" &&
    parts.has("BYMONTH") !== parts.has("BYMONTHDAY")
  )
    return undefined;
  return {
    ...common,
    pattern: {
      unit: "month",
      months: frequency === "YEARLY" ? 12 : 1,
      firstMonth: (startYear - 1970) * 12 + month - 1,
      day,
    },
  };
}

// pyfltr: allow-comment — 起点から数えた番号付きで、`from`より後を漏らさない最初の周期から`to`までの候補を古い順に返す。
function* numberedCandidates(
  { start, interval, pattern }: ScheduleRule,
  from: number,
  to: number,
): Generator<{ index: number; time: number }> {
  const timeOfDay = start % DAY_MS;
  const startDay = start - timeOfDay;

  if (pattern.unit === "month") {
    let index = 0;
    for (
      let month = pattern.firstMonth;
      Date.UTC(1970, month) <= to;
      month += pattern.months * interval
    ) {
      const date = Date.UTC(1970, month, pattern.day);
      if (date < startDay || new Date(date).getUTCDate() !== pattern.day)
        continue;
      yield { index: index++, time: date + timeOfDay };
    }
    return;
  }

  const { days, offsets } = pattern;
  const length = days * interval * DAY_MS;
  const first = days === 7 ? startDay - weekdayOf(start) * DAY_MS : startDay;
  const beforeStart = offsets.filter(
    (offset) => first + offset * DAY_MS < startDay,
  ).length;
  const skipped = Math.max(0, Math.floor((from - first) / length));
  let index = skipped * offsets.length - beforeStart;
  for (let period = first + skipped * length; period <= to; period += length) {
    for (const offset of offsets) {
      yield { index: index++, time: period + offset * DAY_MS + timeOfDay };
    }
  }
}

export function ruleForCreation(rrule: string, created: Date): string {
  const rule = parseScheduleRule(rrule);
  if (!rule) throw new Error("unsupported recurrence rule");
  const from = created.getTime() + SCHEDULE_UTC_OFFSET_MS;
  if (rule.count === Infinity || rule.start >= from) return rrule;

  const to = Math.min(rule.until, Date.UTC(STORABLE_MAX_LOCAL_YEAR + 1, 0) - 1);
  for (const { index, time } of numberedCandidates(rule, from, to)) {
    if (time > to) break;
    if (time < from) continue;
    if (index === 0) return rrule;
    const date = new Date(time).toISOString().slice(0, 10).replaceAll("-", "");
    return rrule.replace(/\d{8}T/, `${date}T`);
  }
  return rrule;
}

export function listOccurrences(
  rule: ScheduleRule,
  after: Date,
  now: Date,
  includeAfter: boolean,
): Date[] {
  const from = after.getTime() + SCHEDULE_UTC_OFFSET_MS;
  const to = Math.min(now.getTime() + SCHEDULE_UTC_OFFSET_MS, rule.until);
  const occurrences: Date[] = [];
  for (const { index, time } of numberedCandidates(rule, from, to)) {
    if (index >= rule.count || time > to) break;
    if (index < 0 || time < from || (time === from && !includeAfter)) continue;
    occurrences.push(new Date(time - SCHEDULE_UTC_OFFSET_MS));
  }
  return occurrences;
}
