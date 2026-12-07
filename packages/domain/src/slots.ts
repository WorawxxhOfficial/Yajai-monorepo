import {
  PILL_SLOTS, ROUND_KEYS, type Medication, type RefillState, type RoundKey,
} from '@yajai/contract';
import { addDays, parseDateKey } from './time';

/** Slot 1 = day 1 morning … slot 28 = day 7 bedtime. dayIndex is 0–6. */
export const slotFor = (dayIndex: number, round: RoundKey) => dayIndex * 4 + ROUND_KEYS.indexOf(round) + 1;

export function slotInfo(slot: number, startDate: string) {
  const dayIndex = Math.floor((slot - 1) / 4);
  const round = ROUND_KEYS[(slot - 1) % 4];
  return { dayIndex, round, date: addDays(parseDateKey(startDate), dayIndex) };
}

/** Pill rounds left in the dish. */
export const remainingRounds = (r: RefillState) => Math.max(0, PILL_SLOTS + 1 - r.nextSlot);

/** Date of the last filled slot: refill before this day ends. */
export const refillDueDate = (r: RefillState) => slotInfo(PILL_SLOTS, r.startDate).date;

export type SlotState = 'filled' | 'dispensed' | 'next' | 'empty';

/** State of every slot for the 7 × 4 grid. Slots of rounds without meds are "empty". */
export function slotStates(r: RefillState, meds: Medication[]): SlotState[] {
  const states: SlotState[] = [];
  for (let s = 1; s <= PILL_SLOTS; s++) {
    const { round } = slotInfo(s, r.startDate);
    const hasMeds = meds.some((m) => m.rounds.includes(round));
    if (!hasMeds) states.push('empty');
    else if (s < r.nextSlot) states.push('dispensed');
    else if (s === r.nextSlot) states.push('next');
    else states.push('filled');
  }
  return states;
}

/** Meds that go into one slot. */
export const medsForRound = (meds: Medication[], round: RoundKey) => meds.filter((m) => m.rounds.includes(round));

/** Slots the refill wizard visits: rounds that have at least one med, in order. */
export function refillPlan(meds: Medication[]): number[] {
  const out: number[] = [];
  for (let s = 1; s <= PILL_SLOTS; s++) {
    const round = ROUND_KEYS[(s - 1) % 4];
    if (meds.some((m) => m.rounds.includes(round))) out.push(s);
  }
  return out;
}

export const addDaysKey = (key: string, days: number) => addDays(parseDateKey(key), days);
