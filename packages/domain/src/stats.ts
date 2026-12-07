import type { RoundState } from '@yajai/contract';

export interface Adherence {
  taken: number;
  total: number;
  /** whole percent, or null when no closed round counts (shown as "–") */
  percent: number | null;
}

/**
 * BRD 4.9: (on_time + late + confirmed) / (closed rounds − skipped), rounded to a whole percent.
 * Open rounds (upcoming, alerting) are not closed and do not count.
 */
export function adherence(states: readonly RoundState[]): Adherence {
  const closed = states.filter((s) => s !== 'upcoming' && s !== 'alerting' && s !== 'skipped');
  const taken = closed.filter((s) => s === 'on_time' || s === 'late' || s === 'confirmed').length;
  const total = closed.length;
  return { taken, total, percent: total ? Math.round((taken / total) * 100) : null };
}

/** "75%" or "–" when there is nothing to divide by. */
export const fmtPercent = (percent: number | null) => (percent === null ? '–' : `${percent}%`);
