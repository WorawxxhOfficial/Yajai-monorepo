/** Patient mode rules (FR-P-1…4): which screen a patient sees and when "รับยาตอนนี้" is open. */
import { TAKE_EARLY_MINUTES, type AppRole, type RoundState } from '@yajai/contract';
import { addMinutes } from './time';

/**
 * FR-P-4, BRD Q35: the simpler patient screens are for someone who is only a patient on every team they
 * belong to. Someone who also looks after a patient (including "ฉันกินยาเอง") keeps the caregiver screens.
 */
export const isPatientOnly = (roles: readonly AppRole[]) => roles.length > 0 && roles.every((r) => r === 'patient');

/** FR-P-1: open while the round alerts, or from TAKE_EARLY_MINUTES before it starts (same as `decideOutcome`). */
export const takeOpen = (state: RoundState, start: Date, now: Date) =>
  state === 'alerting' || (state === 'upcoming' && now >= addMinutes(start, -TAKE_EARLY_MINUTES));

/** The round the patient home is about: the one alerting now, else the next one today, else none. */
export function focusRound<R extends { state: RoundState }>(rounds: readonly R[]): R | null {
  return rounds.find((r) => r.state === 'alerting') ?? rounds.find((r) => r.state === 'upcoming') ?? null;
}
