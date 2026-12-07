import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { DEFAULT_SCHEDULE, ROUND_KEYS, type Schedule } from '@yajai/contract';
import { at, isValidSchedule, scheduleOn, validateScheduleChange, type ScheduleVersion } from './index';

const D = '2026-12-06';
const v0: ScheduleVersion = { effectiveAt: at('2026-11-01', '00:00'), schedule: DEFAULT_SCHEDULE };
const later: Schedule = { morning: '07:00', noon: '12:30', evening: '18:30', bedtime: '21:30' };

describe('schedule changes (FR-SET-2)', () => {
  it('keeps the old time for rounds that had started and uses the new one for the rest', () => {
    const versions = [v0, { effectiveAt: at(D, '12:10'), schedule: later }];
    expect(scheduleOn(versions, D)).toEqual({ morning: '08:00', noon: '12:00', evening: '18:30', bedtime: '21:30' });
    expect(scheduleOn(versions, '2026-12-07')).toEqual(later);
    expect(scheduleOn(versions, '2026-12-05')).toEqual(DEFAULT_SCHEDULE);
  });

  it('applies a change made before a round to that same round', () => {
    expect(scheduleOn([v0, { effectiveAt: at(D, '11:59'), schedule: later }], D).noon).toBe('12:30');
  });

  it('refuses a change that would squeeze a coming round against one that already started (BRD Q15)', () => {
    const tooEarly: Schedule = { morning: '06:00', noon: '10:00', evening: '12:30', bedtime: '21:00' };
    expect(isValidSchedule(tooEarly)).toBe(true);
    expect(validateScheduleChange([v0], tooEarly, at(D, '12:10'))).toEqual([{ round: 'evening', kind: 'gap' }]);
    expect(validateScheduleChange([v0], later, at(D, '12:10'))).toEqual([]);
  });

  it('always yields one of the versions’ times for each round (property)', () => {
    const minute = fc.integer({ min: 0, max: 1439 });
    fc.assert(fc.property(fc.array(minute, { minLength: 1, maxLength: 4 }), (changes) => {
      const versions = [v0, ...changes.map((m, i) => ({
        effectiveAt: at(D, `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`),
        schedule: i % 2 === 0 ? later : DEFAULT_SCHEDULE,
      }))].sort((a, b) => a.effectiveAt.getTime() - b.effectiveAt.getTime());
      const s = scheduleOn(versions, D);
      for (const r of ROUND_KEYS) expect([DEFAULT_SCHEDULE[r], later[r]]).toContain(s[r]);
    }));
  });
});
