import {
  PILL_SLOTS, ROUND_KEYS, SLOT_PILLS_MAX, SLOT_PILLS_WARN_ABOVE,
  type DateKey, type RoundKey, type Schedule,
} from '@yajai/contract';
import { addDays, daysBetween } from './time';
import { roundStart } from './rounds';

/** What the slot rules need from a medication. */
export interface MedForSlots {
  perDose: number;
  rounds: readonly RoundKey[];
}

/** Slot 1 = day 1 morning … slot 28 = day 7 bedtime. dayIndex is 0–6. */
export const slotFor = (dayIndex: number, round: RoundKey) => dayIndex * 4 + ROUND_KEYS.indexOf(round) + 1;

export interface SlotInfo {
  dayIndex: number;
  round: RoundKey;
  date: DateKey;
}

/** Day, round and Thai date of a slot in a cycle that starts on `startDate`. */
export function slotInfo(slot: number, startDate: DateKey): SlotInfo {
  const dayIndex = Math.floor((slot - 1) / 4);
  const round = ROUND_KEYS[(slot - 1) % 4];
  return { dayIndex, round, date: addDays(startDate, dayIndex) };
}

/** The slot of a round in a cycle, or null when the date is outside the 7 days. */
export function slotOfRound(startDate: DateKey, date: DateKey, round: RoundKey): number | null {
  const d = daysBetween(startDate, date);
  return d >= 0 && d < 7 ? slotFor(d, round) : null;
}

/** Pills that go into the slot of one round. */
export const pillsForRound = (meds: readonly MedForSlots[], round: RoundKey) =>
  meds.filter((m) => m.rounds.includes(round)).reduce((n, m) => n + m.perDose, 0);

export const medsForRound = <M extends MedForSlots>(meds: readonly M[], round: RoundKey) =>
  meds.filter((m) => m.rounds.includes(round));

/** FR-MED-3: a slot holds 4–6 pills; warn above 6, refuse above 8. */
export type SlotLoad = 'ok' | 'crowded' | 'overfilled';
export function slotLoad(pills: number): SlotLoad {
  if (pills > SLOT_PILLS_MAX) return 'overfilled';
  if (pills > SLOT_PILLS_WARN_ABOVE) return 'crowded';
  return 'ok';
}

/** Load of every round's slot for a set of medications. */
export const slotLoads = (meds: readonly MedForSlots[]) =>
  Object.fromEntries(ROUND_KEYS.map((r) => [r, slotLoad(pillsForRound(meds, r))])) as Record<RoundKey, SlotLoad>;

/** FR-MED-3 for a whole set of meds: rounds to refuse (`over`) and rounds to warn about (`crowded`), in day order. */
export function slotCheck(meds: readonly MedForSlots[]): { over: RoundKey[]; crowded: RoundKey[] } {
  const loads = slotLoads(meds);
  return { over: ROUND_KEYS.filter((r) => loads[r] === 'overfilled'), crowded: ROUND_KEYS.filter((r) => loads[r] === 'crowded') };
}

/** When a refill happens: rounds of the refill day that already started stay empty (BRD 4.8). */
export interface RefillMoment {
  startDate: DateKey;
  schedule: Schedule;
  refilledAt: Date;
}

/**
 * Slots the refill wizard visits, in order (BRD 4.8): rounds that have at least one medication,
 * minus rounds on day 1 that started before the refill.
 */
export function refillPlan(meds: readonly MedForSlots[], moment?: RefillMoment): number[] {
  const out: number[] = [];
  for (let s = 1; s <= PILL_SLOTS; s++) {
    const round = ROUND_KEYS[(s - 1) % 4];
    if (!meds.some((m) => m.rounds.includes(round))) continue;
    if (moment && s <= 4 && roundStart(moment.startDate, moment.schedule, round) <= moment.refilledAt) continue;
    out.push(s);
  }
  return out;
}

/** Time the device dispenses a slot: the start of its round. */
export const slotDueAt = (slot: number, startDate: DateKey, schedule: Schedule) => {
  const info = slotInfo(slot, startDate);
  return roundStart(info.date, schedule, info.round);
};

/** First slot in the plan whose round has not started yet; PILL_SLOTS + 1 when the dish is used up. */
export function nextSlot(plan: readonly number[], startDate: DateKey, schedule: Schedule, now: Date): number {
  return plan.find((s) => slotDueAt(s, startDate, schedule) > now) ?? PILL_SLOTS + 1;
}

/** Rounds with meds still in the dish: plan slots whose time has not come (BRD 4.8). */
export const remainingRounds = (plan: readonly number[], startDate: DateKey, schedule: Schedule, now: Date) =>
  plan.filter((s) => slotDueAt(s, startDate, schedule) > now).length;

/** "ใกล้หมด" when this many rounds or fewer are left (BRD 4.8, default 6). */
export const isLowStock = (remaining: number, threshold: number) => remaining <= threshold;

/** Refill by the date of the last slot in the plan; null when the plan is empty (BRD 4.8). */
export function refillDueDate(plan: readonly number[], startDate: DateKey): DateKey | null {
  const last = plan[plan.length - 1];
  return last === undefined ? null : slotInfo(last, startDate).date;
}

export type SlotState = 'filled' | 'dispensed' | 'next' | 'empty';

/** State of every slot for the 7 × 4 grid (FR-MED-2). Slots outside the plan are "empty". */
export function slotStates(plan: readonly number[], next: number): SlotState[] {
  const inPlan = new Set(plan);
  const states: SlotState[] = [];
  for (let s = 1; s <= PILL_SLOTS; s++) {
    if (!inPlan.has(s)) states.push('empty');
    else if (s < next) states.push('dispensed');
    else if (s === next) states.push('next');
    else states.push('filled');
  }
  return states;
}
