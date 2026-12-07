import { describe, expect, it } from 'vitest';
import { DEFAULT_ESCALATION, DEFAULT_SCHEDULE } from '@yajai/contract';
import {
  addDays, addMinutes, at, dateKey, daysBetween, dayStart, dueSteps, escalationSteps, fmtTime, fromMinutes, inWindow,
  isNight, medsAt, nextRoundStart, required, roundCloseAt, roundsWithMeds, takenOutcome, toMinutes, viewRound, weekday,
  type RoundFacts,
} from './index';

const D = '2026-12-06'; // Sunday 6 Dec 2026
const S = DEFAULT_SCHEDULE;
const E = DEFAULT_ESCALATION;
const facts = (f: Partial<RoundFacts>): RoundFacts => ({ outcome: null, outcomeAt: null, snoozes: [], ...f });

describe('time (always Asia/Bangkok)', () => {
  it('maps clock times on a Thai date to UTC instants', () => {
    expect(at(D, '08:00').toISOString()).toBe('2026-12-06T01:00:00.000Z');
    expect(at(D, '00:30').toISOString()).toBe('2026-12-05T17:30:00.000Z');
    expect(dayStart(D).toISOString()).toBe('2026-12-05T17:00:00.000Z');
  });

  it('reads Thai date and time back from an instant, across UTC midnight', () => {
    const i = new Date('2026-12-06T18:30:00Z'); // 01:30 on 7 Dec in Bangkok
    expect(dateKey(i)).toBe('2026-12-07');
    expect(fmtTime(i)).toBe('01:30');
  });

  it('adds days across month and year ends and counts days between', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(daysBetween('2026-12-01', '2026-12-06')).toBe(5);
    expect(weekday(D)).toBe(0);
    expect(weekday('2026-12-07')).toBe(1);
  });

  it('converts clock times and wraps minutes', () => {
    expect(toMinutes('21:05')).toBe(1265);
    expect(fromMinutes(1265)).toBe('21:05');
    expect(fromMinutes(-10)).toBe('23:50');
    expect(fromMinutes(1450)).toBe('00:10');
    expect(addMinutes(at(D, '23:50'), 20).toISOString()).toBe(at('2026-12-07', '00:10').toISOString());
  });

  it('checks the night window, wrapping past midnight (BRD 4.3 rule 2)', () => {
    expect(inWindow('05:59', '22:00', '06:00')).toBe(true);
    expect(inWindow('06:00', '22:00', '06:00')).toBe(false);
    expect(inWindow('22:00', '22:00', '06:00')).toBe(true);
    expect(inWindow('13:00', '12:00', '14:00')).toBe(true);
    expect(inWindow('14:00', '12:00', '14:00')).toBe(false);
    expect(isNight(at(D, '23:15'), '22:00', '06:00')).toBe(true);
    expect(isNight(at(D, '21:59'), '22:00', '06:00')).toBe(false);
  });
});

describe('round close time (BRD 4.2)', () => {
  it('closes 120 minutes after start or 30 minutes before the next round, whichever is first', () => {
    expect(fmtTime(roundCloseAt(D, S, 'noon', E))).toBe('14:00');
    expect(fmtTime(roundCloseAt(D, S, 'evening', E))).toBe('20:00');
    const tight = { ...S, evening: '19:00', bedtime: '20:00' };
    expect(fmtTime(roundCloseAt(D, tight, 'evening', E))).toBe('19:30');
  });

  it('uses the next day morning as the round after bedtime', () => {
    expect(nextRoundStart(D, S, 'bedtime').toISOString()).toBe(at('2026-12-07', '08:00').toISOString());
    expect(fmtTime(roundCloseAt(D, S, 'bedtime', E))).toBe('23:00');
    const early = { ...S, morning: '00:30', bedtime: '23:00' };
    const close = roundCloseAt(D, early, 'bedtime', E);
    expect(dateKey(close)).toBe('2026-12-07');
    expect(fmtTime(close)).toBe('00:00');
  });
});

describe('escalation ladder (BRD 4.3)', () => {
  it('builds the default ladder for the noon round', () => {
    const steps = escalationSteps(D, S, 'noon', E);
    expect(steps.map((s) => `${s.time}:${s.kind}`)).toEqual([
      '12:00:device', '12:10:repeat', '12:20:caregiver', '12:30:group', '13:00:final', '14:00:close',
    ]);
  });

  it('suppresses only the group step at night (rule 2)', () => {
    const steps = escalationSteps(D, { ...S, bedtime: '22:00' }, 'bedtime', E);
    expect(steps.filter((s) => s.suppressed).map((s) => s.kind)).toEqual(['group']);
    expect(steps.find((s) => s.kind === 'group')?.time).toBe('22:30');
  });

  it('drops steps at or after the close time (rule 3)', () => {
    const tight = { ...S, evening: '19:00', bedtime: '20:00' };
    // evening closes 19:30 → group (19:30) and final (20:00) never happen
    expect(escalationSteps(D, tight, 'evening', E).map((s) => s.kind)).toEqual(['device', 'repeat', 'caregiver', 'close']);
  });

  it('uses the chosen group delay', () => {
    const steps = escalationSteps(D, S, 'noon', { ...E, group: 45 });
    expect(steps.find((s) => s.kind === 'group')?.time).toBe('12:45');
  });

  it('lists due steps until the round has an outcome or closes (rule 1)', () => {
    const steps = escalationSteps(D, S, 'noon', E);
    const open = viewRound(at(D, '12:25'), D, S, 'noon', E);
    expect(dueSteps(open, steps, at(D, '12:25')).map((s) => s.kind)).toEqual(['device', 'repeat', 'caregiver']);
    const done = viewRound(at(D, '12:25'), D, S, 'noon', E, facts({ outcome: 'on_time', outcomeAt: at(D, '12:05') }));
    expect(dueSteps(done, steps, at(D, '12:25'))).toEqual([]);
    const closed = viewRound(at(D, '14:00'), D, S, 'noon', E);
    expect(dueSteps(closed, steps, at(D, '14:00'))).toEqual([]);
  });
});

describe('round state (BRD 4.1)', () => {
  it('derives the live state from the clock', () => {
    expect(viewRound(at(D, '11:59'), D, S, 'noon', E).state).toBe('upcoming');
    const v = viewRound(at(D, '12:22'), D, S, 'noon', E);
    expect(v.state).toBe('alerting');
    expect(v.minutesLate).toBe(22);
    expect(viewRound(at(D, '14:00'), D, S, 'noon', E).state).toBe('missed');
    expect(viewRound(at(D, '11:00'), D, S, 'noon', E).minutesLate).toBe(0);
  });

  it('uses the recorded outcome when there is one', () => {
    expect(viewRound(at(D, '12:40'), D, S, 'noon', E, facts({ outcome: 'confirmed' })).state).toBe('confirmed');
  });

  it('marks taken within 30 minutes as on time, later as late', () => {
    expect(takenOutcome(at(D, '08:00'), at(D, '08:30'))).toBe('on_time');
    expect(takenOutcome(at(D, '08:00'), at(D, '08:31'))).toBe('late');
    expect(takenOutcome(at(D, '08:00'), at(D, '07:40'))).toBe('on_time');
  });

  it('counts only medications in effect at the round start', () => {
    const m = (created: string, archived: string | null) => ({ rounds: ['noon' as const], createdAt: at(D, created), archivedAt: archived ? at(D, archived) : null });
    const meds = [m('07:00', null), m('12:30', null), m('06:00', '11:00'), m('06:00', '12:00')];
    expect(medsAt(meds, at(D, '12:00'))).toEqual([meds[0]]);
  });

  it('gives rounds without meds no state at all', () => {
    expect(roundsWithMeds([{ rounds: ['noon'] }, { rounds: ['morning', 'noon'] }])).toEqual(['morning', 'noon']);
    expect(roundsWithMeds([])).toEqual([]);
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
