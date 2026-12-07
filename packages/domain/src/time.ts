import type { ClockTime } from '@yajai/contract';

/** All dates are treated in the device's local time zone (Asia/Bangkok for YaJai users). */

export const toMinutes = (t: ClockTime): number => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

export const pad2 = (n: number) => String(n).padStart(2, '0');

export const fmtTime = (d: Date): ClockTime => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

/** "YYYY-MM-DD" in local time. */
export const dateKey = (d: Date): string => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

export const parseDateKey = (key: string): Date => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const addMinutes = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

export const addDays = (d: Date, days: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + days);
  return x;
};

export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Local Date for a clock time on the given day. */
export const at = (day: Date, t: ClockTime) => addMinutes(startOfDay(day), toMinutes(t));

export const minutesBetween = (a: Date, b: Date) => Math.floor((b.getTime() - a.getTime()) / 60_000);

/** True when the clock time falls in a window that may wrap past midnight (e.g. 22:00–06:00). */
export const inWindow = (t: ClockTime, start: ClockTime, end: ClockTime) => {
  const x = toMinutes(t), s = toMinutes(start), e = toMinutes(end);
  return s <= e ? x >= s && x < e : x >= s || x < e;
};

export const THAI_DAY_SHORT = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
export const THAI_DAY_LONG = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
