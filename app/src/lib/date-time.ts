export const SCHEDULE_TIMEZONE = "Asia/Tokyo";
export const SCHEDULE_UTC_OFFSET_MS = 9 * 3600 * 1000;

export function getUtcOffsetMinutes(): number {
  return -new Date().getTimezoneOffset();
}

export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatLocalMinute(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return `${date.getFullYear()}/${pad2(date.getMonth() + 1)}/${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatLocalIso(date: Date): string {
  const offset = -date.getTimezoneOffset();
  const minutes = Math.abs(offset);
  const zone = `${offset < 0 ? "-" : "+"}${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;
  const local = new Date(date.getTime() + offset * 60_000);
  return local.toISOString().slice(0, -1) + zone;
}
