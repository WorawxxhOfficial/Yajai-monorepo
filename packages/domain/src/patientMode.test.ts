import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { DEFAULT_ESCALATION, DEFAULT_SCHEDULE, ROUND_OUTCOMES, TAKE_EARLY_MINUTES, type RoundState } from '@yajai/contract';
import { addMinutes, at, decideOutcome, focusRound, isPatientOnly, takeOpen, viewRound } from './index';

const D = '2026-12-06';
const start = at(D, '12:00');

describe('patient mode (FR-P-4, BRD Q35)', () => {
  it('is only for someone who is a patient on every team', () => {
    expect(isPatientOnly(['patient'])).toBe(true);
    expect(isPatientOnly(['patient', 'patient'])).toBe(true);
    expect(isPatientOnly(['patient', 'caregiver'])).toBe(false);
    expect(isPatientOnly(['caregiver'])).toBe(false);
    expect(isPatientOnly([])).toBe(false);
  });
});

describe('"รับยาตอนนี้" (FR-P-1)', () => {
  it('opens 30 minutes before the start and while alerting', () => {
    expect(takeOpen('upcoming', start, addMinutes(start, -TAKE_EARLY_MINUTES - 1))).toBe(false);
    expect(takeOpen('upcoming', start, addMinutes(start, -TAKE_EARLY_MINUTES))).toBe(true);
    expect(takeOpen('alerting', start, addMinutes(start, 90))).toBe(true);
  });

  it('is closed for every closed round', () => {
    for (const s of ROUND_OUTCOMES) expect(takeOpen(s, start, start)).toBe(false);
  });

  it('agrees with the server rule for an open round', () => {
    fc.assert(fc.property(fc.integer({ min: -120, max: 200 }), (offset) => {
      const now = addMinutes(start, offset);
      const v = viewRound(now, D, DEFAULT_SCHEDULE, 'noon', DEFAULT_ESCALATION);
      expect(takeOpen(v.state, v.start, now)).toBe(decideOutcome(v, 'take', now).ok);
    }));
  });
});

describe('focus round', () => {
  const r = (state: RoundState, id: string) => ({ state, id });
  it('prefers the alerting round, then the next upcoming one', () => {
    expect(focusRound([r('on_time', 'a'), r('alerting', 'b'), r('upcoming', 'c')])?.id).toBe('b');
    expect(focusRound([r('missed', 'a'), r('upcoming', 'c'), r('upcoming', 'd')])?.id).toBe('c');
    expect(focusRound([r('on_time', 'a'), r('missed', 'b')])).toBeNull();
  });
});
