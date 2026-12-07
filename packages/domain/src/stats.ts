import type { RoundState } from '@yajai/contract';

/**
 * Adherence for the history header: rounds where the pills were taken
 * (on time, late, or confirmed by a caregiver) out of all closed rounds that were not skipped.
 */
export function adherence(states: RoundState[]) {
  const closed = states.filter((s) => s !== 'upcoming' && s !== 'alerting' && s !== 'skipped');
  const taken = closed.filter((s) => s === 'on_time' || s === 'late' || s === 'confirmed').length;
  const total = closed.length;
  return { taken, total, percent: total ? Math.round((taken / total) * 100) : 0 };
}
