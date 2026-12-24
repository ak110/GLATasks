export const SCHEDULE_TIMEZONE = "Asia/Tokyo";
export const SCHEDULE_UTC_OFFSET_MS = 9 * 3600 * 1000;

// pyfltr: allow-comment — 単項マイナスはUTCで-0を返し、JSONに保存して読み直した0と一致しなくなるため、0から引く。
function utcOffsetMinutesOf(date: Date): number {
  return 0 - date.getTimezoneOffset();
}

export function getUtcOffsetMinutes(): number {
  return utcOffsetMinutesOf(new Date());
}

export function getDeviceTimeZone() {
  return {
    tzOffsetMinutes: getUtcOffsetMinutes(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

// pyfltr: allow-comment — 「yyyy/MM/dd HH:mm」の現地の日時での時差を返す。
// pyfltr: allow-comment — 時計を戻す日に2回ある時刻は、nearが同じ頃ならその側、ほかは1回目とする。
export function utcOffsetMinutesAt(localMinute: string, near: Date): number {
  const [year, month, day, hour, minute] = localMinute
    .split(/[/ :]/)
    .map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const nearOffset = utcOffsetMinutesOf(near);
  const candidate = wall - nearOffset * 60_000;
  if (
    Math.abs(candidate - near.getTime()) < 24 * 3600_000 &&
    formatLocalMinute(new Date(candidate)) === localMinute
  )
    return nearOffset;
  const local = new Date(year, month - 1, day, hour, minute);
  return Math.round((wall - local.getTime()) / 60_000);
}

export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatLocalMinute(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return `${date.getFullYear()}/${pad2(date.getMonth() + 1)}/${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatLocalIso(date: Date): string {
  const offset = utcOffsetMinutesOf(date);
  const minutes = Math.abs(offset);
  const zone = `${offset < 0 ? "-" : "+"}${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;
  const local = new Date(date.getTime() + offset * 60_000);
  return local.toISOString().slice(0, -1) + zone;
}
