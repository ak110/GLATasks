import { datetime, RRule, rrulestr, type Weekday } from "rrule";
import {
  pad2,
  SCHEDULE_TIMEZONE,
  SCHEDULE_UTC_OFFSET_MS,
} from "#lib/date-time.ts";
import { describeSchedule } from "#lib/schedule-utils.ts";

type FreqOption = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
type EndCondition = "never" | "count" | "until";

export type RecurrenceFields = {
  freq: FreqOption;
  interval: number;
  selectedWeekdays: string[];
  monthDay: number;
  yearMonth: number;
  timeStr: string;
  endCondition: EndCondition;
  count: number;
  untilDateStr: string;
};
export type StartDate = { year: number; month: number; day: number };

const FREQ_TO_RRULE = {
  DAILY: RRule.DAILY,
  WEEKLY: RRule.WEEKLY,
  MONTHLY: RRule.MONTHLY,
  YEARLY: RRule.YEARLY,
} as const;
const RRULE_TO_FREQ: Record<number, FreqOption> = {
  [RRule.DAILY]: "DAILY",
  [RRule.WEEKLY]: "WEEKLY",
  [RRule.MONTHLY]: "MONTHLY",
  [RRule.YEARLY]: "YEARLY",
};

export const INTERVAL_UNITS: Record<FreqOption, string> = {
  DAILY: "日ごと",
  WEEKLY: "週間ごと",
  MONTHLY: "か月ごと",
  YEARLY: "年ごと",
};

export const WEEKDAY_OPTIONS: { code: string; label: string }[] = [
  { code: "MO", label: "月" },
  { code: "TU", label: "火" },
  { code: "WE", label: "水" },
  { code: "TH", label: "木" },
  { code: "FR", label: "金" },
  { code: "SA", label: "土" },
  { code: "SU", label: "日" },
];

const WEEKDAY_CODE_TO_RRULE: Record<string, Weekday> = {
  MO: RRule.MO,
  TU: RRule.TU,
  WE: RRule.WE,
  TH: RRule.TH,
  FR: RRule.FR,
  SA: RRule.SA,
  SU: RRule.SU,
};

export function defaultRecurrence(): RecurrenceFields {
  return {
    freq: "WEEKLY",
    interval: 1,
    selectedWeekdays: [],
    monthDay: 1,
    yearMonth: 1,
    timeStr: "09:00",
    endCondition: "never",
    count: 10,
    untilDateStr: "",
  };
}

// pyfltr: allow-comment — ブラウザのタイムゾーンに依存せず、Asia/Tokyoの暦日（年・月・日）を取得する。
// pyfltr: allow-comment — `new Date().getFullYear()`等はブラウザTZ依存でAsia/Tokyoとずれ得るため使用しない。
function getTokyoTodayParts(): StartDate {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: SCHEDULE_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)!.value);
  return { year: get("year"), month: get("month"), day: get("day") };
}

function parseRule(rrule: string): RRule | undefined {
  const rule = rrulestr(rrule, { tzid: SCHEDULE_TIMEZONE });
  return rule instanceof RRule ? rule : undefined;
}

// pyfltr: allow-comment — 繰り返しの起点の日。既存の定期TODOは元の起点を保ち、新規は今日とする。
export function startDateOf(rrule: string | undefined): StartDate {
  const dtstart = rrule && parseRule(rrule)?.options.dtstart;
  if (!dtstart) return getTokyoTodayParts();
  return {
    year: dtstart.getUTCFullYear(),
    month: dtstart.getUTCMonth() + 1,
    day: dtstart.getUTCDate(),
  };
}

// pyfltr: allow-comment — 曜日を選ばない毎週の繰り返しは、起点の日の曜日になる。間隔が空欄の間は1とみなす。
export function describeUnselectedWeekday(
  interval: number | null | undefined,
  startDate: StartDate,
): string {
  const rrule = buildRrule(
    { ...defaultRecurrence(), interval: interval || 1 },
    startDate,
  );
  return describeSchedule(rrule);
}

function formatDateInput(d: Date): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function formatUntilUtc(d: Date): string {
  const utcMs = d.getTime() - SCHEDULE_UTC_OFFSET_MS;
  return new Date(utcMs)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

export function loadRecurrence(rrule: string): RecurrenceFields {
  const fields = defaultRecurrence();
  const o = parseRule(rrule)?.options;
  if (!o) return fields;
  fields.freq = RRULE_TO_FREQ[o.freq] ?? "WEEKLY";
  fields.interval = o.interval;
  fields.selectedWeekdays = (o.byweekday ?? []).map(
    (w) => WEEKDAY_OPTIONS[w]!.code,
  );
  fields.monthDay = o.bymonthday?.[0] ?? fields.monthDay;
  fields.yearMonth = o.bymonth?.[0] ?? fields.yearMonth;
  fields.timeStr = `${pad2(o.dtstart.getUTCHours())}:${pad2(o.dtstart.getUTCMinutes())}`;
  if (o.count) {
    fields.endCondition = "count";
    fields.count = o.count;
  } else if (o.until) {
    fields.endCondition = "until";
    fields.untilDateStr = formatDateInput(o.until);
  }
  return fields;
}

export function buildRrule(
  fields: RecurrenceFields,
  startDate: StartDate,
): string {
  const [hour, minute] = fields.timeStr.split(":").map(Number);
  const options: ConstructorParameters<typeof RRule>[0] = {
    freq: FREQ_TO_RRULE[fields.freq],
    interval: fields.interval,
    dtstart: datetime(
      startDate.year,
      startDate.month,
      startDate.day,
      hour!,
      minute!,
      0,
    ),
    tzid: SCHEDULE_TIMEZONE,
  };
  if (fields.freq === "WEEKLY" && fields.selectedWeekdays.length > 0) {
    options.byweekday = fields.selectedWeekdays.map(
      (code) => WEEKDAY_CODE_TO_RRULE[code]!,
    );
  }
  if (fields.freq === "MONTHLY") {
    options.bymonthday = [fields.monthDay];
  }
  if (fields.freq === "YEARLY") {
    options.bymonth = [fields.yearMonth];
    options.bymonthday = [fields.monthDay];
  }
  if (fields.endCondition === "count") {
    options.count = fields.count;
  }

  const rruleStr = new RRule(options).toString();
  if (fields.endCondition !== "until" || !fields.untilDateStr) return rruleStr;
  const [y, m, d] = fields.untilDateStr.split("-").map(Number);
  const untilUtc = formatUntilUtc(datetime(y!, m!, d!, 23, 59, 59));
  return rruleStr.replace(
    /^(RRULE:.*)$/m,
    (line) => `${line};UNTIL=${untilUtc}`,
  );
}
