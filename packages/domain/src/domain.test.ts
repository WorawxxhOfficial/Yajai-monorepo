import { describe, expect, it } from 'vitest';
import { DEFAULT_ESCALATION, DEFAULT_SCHEDULE } from '@yajai/contract';
import {
  adherence, escalationSteps, missedStreak, refillPlan, remainingRounds, roundCloseAt, slotFor, slotInfo,
  slotStates, takenOutcome, viewRound, fmtTime, at, inWindow, required,
} from './index';

const day = new Date(2026, 11, 6); // Sunday 6 Dec 2026
const S = DEFAULT_SCHEDULE;
const E = DEFAULT_ESCALATION;

describe('rounds', () => {
  it('closes noon at 14:00 (120 min) and evening at 20:00 (the 120-min limit comes first)', () => {
    expect(fmtTime(roundCloseAt(day, S, 'noon', E))).toBe('14:00');
    expect(fmtTime(roundCloseAt(day, S, 'evening', E))).toBe('20:00');
    expect(fmtTime(roundCloseAt(day, S, 'bedtime', E))).toBe('23:00');
    const tight = { ...S, evening: '19:00', bedtime: '20:00' };
    expect(fmtTime(roundCloseAt(day, tight, 'evening', E))).toBe('19:30');
  });

  it('builds the design ladder for the noon round', () => {
    const steps = escalationSteps(day, S, 'noon', E);
    expect(steps.map((s) => `${s.time}:${s.kind}`)).toEqual([
      '12:00:device', '12:10:repeat', '12:20:caregiver', '12:30:group', '13:00:final', '14:00:close',
    ]);
  });

  it('suppresses group alerts at night', () => {
    const late = { ...S, bedtime: '22:00' };
    const group = escalationSteps(day, late, 'bedtime', E).find((s) => s.kind === 'group');
    expect(group?.time).toBe('22:30');
    expect(group?.suppressed).toBe(true);
    expect(inWindow('05:59', '22:00', '06:00')).toBe(true);
    expect(inWindow('06:00', '22:00', '06:00')).toBe(false);
  });

  it('derives live state from the clock', () => {
    expect(viewRound(at(day, '11:00'), day, S, 'noon', E).state).toBe('upcoming');
    const v = viewRound(at(day, '12:22'), day, S, 'noon', E);
    expect(v.state).toBe('alerting');
    expect(v.minutesLate).toBe(22);
    expect(viewRound(at(day, '14:00'), day, S, 'noon', E).state).toBe('missed');
    const rec = { patientId: 'p', date: '2026-12-06', round: 'noon' as const, outcome: 'confirmed' as const };
    expect(viewRound(at(day, '12:40'), day, S, 'noon', E, rec).state).toBe('confirmed');
  });

  it('marks late after 30 minutes', () => {
    expect(takenOutcome(at(day, '08:00'), at(day, '08:24'))).toBe('on_time');
    expect(takenOutcome(at(day, '08:00'), at(day, '08:45'))).toBe('late');
  });

  it('counts missed streaks from the newest round', () => {
    expect(missedStreak(['on_time', 'missed', 'missed'])).toBe(2);
    expect(missedStreak(['missed', 'on_time'])).toBe(0);
  });
});

describe('slots', () => {
  it('maps slot 1 to day 1 morning and slot 28 to day 7 bedtime', () => {
    expect(slotFor(0, 'morning')).toBe(1);
    expect(slotFor(6, 'bedtime')).toBe(28);
    expect(slotInfo(10, '2026-12-06')).toMatchObject({ dayIndex: 2, round: 'noon' });
  });

  it('counts remaining rounds', () => {
    expect(remainingRounds({ startDate: '2026-12-01', nextSlot: 20 })).toBe(9);
    expect(remainingRounds({ startDate: '2026-12-01', nextSlot: 29 })).toBe(0);
  });

  it('skips rounds without meds in the refill plan and slot grid', () => {
    const meds = [{ id: 'a', patientId: 'p', name: 'x', perDose: 1, rounds: ['morning' as const], food: 'after' as const }];
    expect(refillPlan(meds)).toEqual([1, 5, 9, 13, 17, 21, 25]);
    const st = slotStates({ startDate: '2026-12-01', nextSlot: 5 }, meds);
    expect(st[0]).toBe('dispensed');
    expect(st[1]).toBe('empty');
    expect(st[4]).toBe('next');
    expect(st[8]).toBe('filled');
  });
});

describe('stats', () => {
  it('ignores skipped and open rounds', () => {
    expect(adherence(['on_time', 'late', 'confirmed', 'missed', 'skipped', 'alerting'])).toEqual({ taken: 3, total: 4, percent: 75 });
  });
});

describe('required', () => {
  it('returns present values, including falsy ones', () => {
    expect(required(0, 'zero')).toBe(0);
    expect(required('', 'empty')).toBe('');
  });
  it('throws with the name of the missing value', () => {
    expect(() => required(undefined, 'patient malee')).toThrow('Missing required value: patient malee');
    expect(() => required(null, 'root element')).toThrow('root element');
  });
});
