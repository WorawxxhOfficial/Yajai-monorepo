import type { ClockTime, DateKey } from '@yajai/contract';

/**
 * Time in YaJai is always Asia/Bangkok (UTC+7, no daylight saving), whatever time zone the
 * server or browser runs in. Calendar days are `DateKey` strings ("YYYY-MM-DD", Thai date);
 * instants are `Date` objects. Rules never call `new Date()`: callers pass `now` in.
 */
export const BANGKOK_OFFSET_MINUTES = 7 * 60;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const OFFSET_MS = BANGKOK_OFFSET_MINUTES * MINUTE_MS;

export const pad2 = (n: number) => String(n).padStart(2, '0');

/** Minutes since midnight for "HH:MM". */
export const toMinutes = (t: ClockTime): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export const fromMinutes = (min: number): ClockTime => {
  const m = ((min % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
};

/** The instant shifted so its UTC fields read as Bangkok wall-clock fields. */
const wall = (d: Date) => new Date(d.getTime() + OFFSET_MS);

/** "HH:MM" Thai time of an instant. */
export const fmtTime = (d: Date): ClockTime => {
  const w = wall(d);
  return `${pad2(w.getUTCHours())}:${pad2(w.getUTCMinutes())}`;
};

/** Thai calendar date of an instant. */
export const dateKey = (d: Date): DateKey => {
  const w = wall(d);
  return `${w.getUTCFullYear()}-${pad2(w.getUTCMonth() + 1)}-${pad2(w.getUTCDate())}`;
};

/** Midnight (Thai time) at the start of a date, as an instant. */
export const dayStart = (key: DateKey): Date => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) - OFFSET_MS);
};

/** The instant of a clock time on a Thai date. */
export const at = (key: DateKey, t: ClockTime): Date => addMinutes(dayStart(key), toMinutes(t));

export const addMinutes = (d: Date, min: number) => new Date(d.getTime() + min * MINUTE_MS);

export const addDays = (key: DateKey, days: number): DateKey => dateKey(new Date(dayStart(key).getTime() + days * DAY_MS));

/** Whole days from `a` to `b` (both Thai dates). */
export const daysBetween = (a: DateKey, b: DateKey) => Math.round((dayStart(b).getTime() - dayStart(a).getTime()) / DAY_MS);

/** 0 = Sunday … 6 = Saturday, for a Thai date. */
export const weekday = (key: DateKey) => new Date(dayStart(key).getTime() + OFFSET_MS).getUTCDay();

/** Whole minutes from `a` to `b`, rounded down. */
export const minutesBetween = (a: Date, b: Date) => Math.floor((b.getTime() - a.getTime()) / MINUTE_MS);

/** True when the clock time falls in a window that may wrap past midnight (e.g. 22:00–06:00). Empty when start = end. */
export const inWindow = (t: ClockTime, start: ClockTime, end: ClockTime) => {
  const x = toMinutes(t), s = toMinutes(start), e = toMinutes(end);
  return s <= e ? x >= s && x < e : x >= s || x < e;
};

/** Night window check for an instant (BRD 4.3 rule 2). */
export const isNight = (instant: Date, nightStart: ClockTime, nightEnd: ClockTime) =>
  inWindow(fmtTime(instant), nightStart, nightEnd);

export const THAI_DAY_SHORT = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
export const THAI_DAY_LONG = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
