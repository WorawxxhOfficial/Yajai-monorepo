import { MIN_ROUND_GAP_MINUTES, ROUND_KEYS, type RoundKey, type Schedule } from '@yajai/contract';
import { toMinutes } from './time';

export interface ScheduleProblem {
  /** the round that is too close to (or not after) the one before it; `morning` for the overnight gap */
  round: RoundKey;
  kind: 'order' | 'gap';
}

/**
 * FR-SET-2: rounds go morning → bedtime within one day, at least 60 minutes apart.
 * The overnight gap (bedtime → next morning) must also be at least 60 minutes (BRD 15 Q4).
 */
export function validateSchedule(s: Schedule): ScheduleProblem[] {
  const problems: ScheduleProblem[] = [];
  for (let i = 1; i < ROUND_KEYS.length; i++) {
    const prev = toMinutes(s[ROUND_KEYS[i - 1]]);
    const cur = toMinutes(s[ROUND_KEYS[i]]);
    if (cur <= prev) problems.push({ round: ROUND_KEYS[i], kind: 'order' });
    else if (cur - prev < MIN_ROUND_GAP_MINUTES) problems.push({ round: ROUND_KEYS[i], kind: 'gap' });
  }
  if (problems.length === 0) {
    const overnight = 1440 - toMinutes(s.bedtime) + toMinutes(s.morning);
    if (overnight < MIN_ROUND_GAP_MINUTES) problems.push({ round: 'morning', kind: 'gap' });
  }
  return problems;
}

export const isValidSchedule = (s: Schedule) => validateSchedule(s).length === 0;
