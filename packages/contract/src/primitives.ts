/**
 * Building blocks shared by every schema: rounds, dates, clock times and the labels shown to users.
 * Source: BRD sections 3, 4.1 and 8.
 */
import { z } from 'zod';

// ------------------------------------------------------------------ rounds

export const ROUND_KEYS = ['morning', 'noon', 'evening', 'bedtime'] as const;
export const RoundKeySchema = z.enum(ROUND_KEYS);
export type RoundKey = z.infer<typeof RoundKeySchema>;

export const ROUND_LABEL: Record<RoundKey, string> = {
  morning: 'เช้า',
  noon: 'กลางวัน',
  evening: 'เย็น',
  bedtime: 'ก่อนนอน',
};

// ------------------------------------------------------------------ time

/** Weekday names, index 0 = Sunday (matches `weekday()` in the domain). */
export const WEEKDAY_SHORT = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'] as const;
export const WEEKDAY_LONG = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'] as const;

const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** "HH:MM", 24-hour, in Asia/Bangkok local time. */
export const ClockTimeSchema = z.string().regex(CLOCK_TIME, 'expected HH:MM');
export type ClockTime = z.infer<typeof ClockTimeSchema>;

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written as "YYYY-MM-DD" (rejects 2026-02-30). */
export function isDateKey(value: string): boolean {
  const m = DATE_KEY.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === d;
}

/** A calendar date "YYYY-MM-DD" in Thai time. */
export const DateKeySchema = z.string().refine(isDateKey, 'expected a real date YYYY-MM-DD');
export type DateKey = z.infer<typeof DateKeySchema>;

/** An instant as an ISO 8601 string with offset (what the API sends and receives). */
export const InstantSchema = z.iso.datetime({ offset: true });
export type Instant = z.infer<typeof InstantSchema>;

export const ScheduleSchema = z.object({
  morning: ClockTimeSchema,
  noon: ClockTimeSchema,
  evening: ClockTimeSchema,
  bedtime: ClockTimeSchema,
});
export type Schedule = z.infer<typeof ScheduleSchema>;

export const DEFAULT_SCHEDULE: Schedule = { morning: '08:00', noon: '12:00', evening: '18:00', bedtime: '21:00' };

// ------------------------------------------------------------------ round outcomes (BRD 4.1)

export const ROUND_OUTCOMES = ['on_time', 'late', 'confirmed', 'skipped', 'missed'] as const;
export const RoundOutcomeSchema = z.enum(ROUND_OUTCOMES);
export type RoundOutcome = z.infer<typeof RoundOutcomeSchema>;

export const RoundLiveStateSchema = z.enum(['upcoming', 'alerting']);
export type RoundLiveState = z.infer<typeof RoundLiveStateSchema>;

export const RoundStateSchema = z.union([RoundOutcomeSchema, RoundLiveStateSchema]);
export type RoundState = z.infer<typeof RoundStateSchema>;

export const OUTCOME_LABEL: Record<RoundOutcome, string> = {
  on_time: 'ตรงเวลา',
  late: 'กินช้า',
  confirmed: 'ผู้ดูแลยืนยัน',
  skipped: 'ข้าม',
  missed: 'พลาด',
};

export const SkipReasonSchema = z.enum(['doctor', 'hospital', 'away']);
export type SkipReason = z.infer<typeof SkipReasonSchema>;

export const SKIP_REASON_LABEL: Record<SkipReason, string> = {
  doctor: 'หมอสั่งงด',
  hospital: 'อยู่โรงพยาบาล',
  away: 'ไม่อยู่บ้าน',
};

/** How an outcome was recorded. */
export const ActionChannelSchema = z.enum(['device', 'app', 'line_private', 'line_group', 'system']);
export type ActionChannel = z.infer<typeof ActionChannelSchema>;

// ------------------------------------------------------------------ medications

export const FoodTimingSchema = z.enum(['before', 'after', 'none']);
export type FoodTiming = z.infer<typeof FoodTimingSchema>;
export const FOOD_LABEL: Record<FoodTiming, string> = { before: 'ก่อนอาหาร', after: 'หลังอาหาร', none: 'ไม่ระบุ' };

/** Pills per dose for one medication (FR-MED-1). */
export const PER_DOSE_MIN = 1;
export const PER_DOSE_MAX = 4;

/** Pills one slot holds comfortably / at most (FR-MED-3). */
export const SLOT_PILLS_WARN_ABOVE = 6;
export const SLOT_PILLS_MAX = 8;

/** The dish has 28 pill slots + 1 home slot (slot 0). Slot 1 = day 1 morning, slot 28 = day 7 bedtime. */
export const PILL_SLOTS = 28;
export const DISH_SLOTS = 29;

// ------------------------------------------------------------------ ids

export const UuidSchema = z.uuid();

/** Device ids are printed on the sticker, e.g. "YJ-7Q3K". */
export const DeviceIdSchema = z.string().regex(/^YJ-[0-9A-Z]{4}$/, 'expected a device id like YJ-7Q3K');
export type DeviceId = z.infer<typeof DeviceIdSchema>;

/** Claim code alphabet: A–Z without O and I, digits 2–9 (BRD 5.8). */
export const CLAIM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ClaimCodeSchema = z.string().regex(/^[A-HJ-NP-Z2-9]{6}$/, 'expected a 6-character claim code');

/** Six-digit one-time code for linking LINE (FR-LINE-1). */
export const LinkCodeSchema = z.string().regex(/^\d{6}$/, 'expected 6 digits');

/** Stable id of a round, used in URLs, LINE postbacks and urgent alerts. */
export const roundId = (date: DateKey, round: RoundKey) => `${date}_${round}`;
