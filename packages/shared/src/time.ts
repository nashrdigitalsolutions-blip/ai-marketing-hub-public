/**
 * Timezone helpers built on Intl (no dependencies). Scheduling is always shown
 * and entered in the organization's timezone, then stored in UTC.
 */

export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string) {
  let f = formatterCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatterCache.set(timeZone, f);
  }
  return f;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

export function zonedParts(date: Date, timeZone: string): ZonedParts {
  const out: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(date)) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return { year: out.year!, month: out.month!, day: out.day!, hour: out.hour! % 24, minute: out.minute!, second: out.second! };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "YYYY-MM-DD" of the instant in the given timezone. */
export function dayKey(date: Date, timeZone: string): string {
  const p = zonedParts(date, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** "HH:mm" of the instant in the given timezone. */
export function timeKey(date: Date, timeZone: string): string {
  const p = zonedParts(date, timeZone);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/** Value for an <input type="datetime-local"> in the given timezone. */
export function toLocalInputValue(date: Date, timeZone: string): string {
  return `${dayKey(date, timeZone)}T${timeKey(date, timeZone)}`;
}

function offsetMs(date: Date, timeZone: string): number {
  const p = zonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * Converts a wall-clock time ("YYYY-MM-DDTHH:mm" or "YYYY-MM-DD HH:mm") in
 * `timeZone` to the UTC instant. Non-existent times (DST gaps) move forward.
 */
export function zonedTimeToUtc(local: string, timeZone: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(local.trim());
  if (!m) throw new Error(`Invalid local date-time: ${local}`);
  const [, y, mo, d, h, mi, s] = m;
  const guess = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0));
  let result = guess - offsetMs(new Date(guess), timeZone);
  const second = guess - offsetMs(new Date(result), timeZone);
  if (second !== result) result = second;
  return new Date(result);
}

function keyToUtcDate(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!));
}
function utcDateToKey(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** Calendar arithmetic on "YYYY-MM-DD" keys (timezone-free). */
export function addDaysToKey(key: string, days: number): string {
  const d = keyToUtcDate(key);
  d.setUTCDate(d.getUTCDate() + days);
  return utcDateToKey(d);
}

/** Adds months, clamping the day to the end of the target month (Jan 31 + 1 month = Feb 28/29). */
export function addMonthsToKey(key: string, months: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const total = y! * 12 + (m! - 1) + months;
  const ty = Math.floor(total / 12);
  const tm = total % 12;
  const lastDay = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return `${ty}-${pad(tm + 1)}-${pad(Math.min(d!, lastDay))}`;
}

/** 0 = Sunday ... 6 = Saturday */
export function weekdayOfKey(key: string): number {
  return keyToUtcDate(key).getUTCDay();
}

/** First day of the week containing `key` (weeks start on Monday by default). */
export function startOfWeekKey(key: string, weekStartsOn = 1): string {
  const diff = (weekdayOfKey(key) - weekStartsOn + 7) % 7;
  return addDaysToKey(key, -diff);
}

/** Day keys shown in a month grid: whole weeks covering the month. */
export function monthGridKeys(year: number, month: number, weekStartsOn = 1): string[] {
  const first = `${year}-${pad(month)}-01`;
  const start = startOfWeekKey(first, weekStartsOn);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = `${year}-${pad(month)}-${pad(lastDay)}`;
  const end = addDaysToKey(startOfWeekKey(last, weekStartsOn), 6);
  const keys: string[] = [];
  for (let k = start; k <= end; k = addDaysToKey(k, 1)) keys.push(k);
  return keys;
}

export const RECURRENCE_FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY"] as const;
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number];

/**
 * Occurrence instants for a recurring schedule, keeping the same wall-clock
 * time in `timeZone` (so DST changes don't shift the posting time).
 * The first occurrence is `start` itself.
 */
export function recurrenceOccurrences(start: Date, timeZone: string, frequency: RecurrenceFrequency, count: number): Date[] {
  const key = dayKey(start, timeZone);
  const time = timeKey(start, timeZone);
  const out: Date[] = [start];
  for (let i = 1; i < count; i++) {
    const k =
      frequency === "DAILY" ? addDaysToKey(key, i) : frequency === "WEEKLY" ? addDaysToKey(key, 7 * i) : addMonthsToKey(key, i);
    out.push(zonedTimeToUtc(`${k}T${time}`, timeZone));
  }
  return out;
}
