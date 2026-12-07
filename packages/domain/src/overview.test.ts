import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { DEFAULT_ESCALATION, DEFAULT_SCHEDULE, ROUND_OUTCOMES, type RoundState } from '@yajai/contract';
import { alertStage, at, escalationSteps, offlineBanner, overviewRank, sortOverview, stepFired } from './index';

const D = '2026-12-06';
const steps = (hhmm: string, night = false) => {
  const schedule = night ? { ...DEFAULT_SCHEDULE, bedtime: '22:30' as const } : DEFAULT_SCHEDULE;
  const now = at(D, hhmm);
  return escalationSteps(D, schedule, night ? 'bedtime' : 'noon', DEFAULT_ESCALATION, []).map((s) => ({ ...s, fired: stepFired(s, now) }));
};

describe('overview order (FR-D1-2)', () => {
  it('puts urgent first, then alerting, then the rest', () => {
    expect(overviewRank({ urgent: true, states: ['on_time'] })).toBe(0);
    expect(overviewRank({ urgent: false, states: ['on_time', 'alerting'] })).toBe(1);
    expect(overviewRank({ urgent: false, states: ['missed', 'upcoming'] })).toBe(2);
  });

  it('keeps the original order among cards of the same rank', () => {
    const cards = [{ id: 'a', r: 2 }, { id: 'b', r: 1 }, { id: 'c', r: 2 }, { id: 'd', r: 0 }, { id: 'e', r: 1 }];
    expect(sortOverview(cards, (c) => c.r).map((c) => c.id)).toEqual(['d', 'b', 'e', 'a', 'c']);
  });

  it('never ranks a calm card above an urgent or alerting one (property)', () => {
    const states: RoundState[] = [...ROUND_OUTCOMES, 'upcoming', 'alerting'];
    const state = fc.constantFrom(...states);
    const card = fc.record({ urgent: fc.boolean(), states: fc.array(state, { maxLength: 4 }) });
    fc.assert(fc.property(fc.array(card, { maxLength: 8 }), (cards) => {
      const ranks = sortOverview(cards, overviewRank).map(overviewRank);
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    }));
  });
});

describe('alert stage (FR-D1-3)', () => {
  it('follows the newest fired step', () => {
    expect(alertStage(steps('12:05'), false)).toBe('device');
    expect(alertStage(steps('12:21'), false)).toBe('caregiver');
    expect(alertStage(steps('12:31'), false)).toBe('group');
    expect(alertStage(steps('12:46'), false)).toBe('group');
  });

  it('shows a snooze in force before anything else', () => {
    expect(alertStage(steps('12:31'), true)).toBe('snoozed');
  });

  it('ignores a group step suppressed by the night window', () => {
    const night = steps('23:05', true);
    expect(night.some((s) => s.kind === 'group' && s.suppressed && !s.fired)).toBe(true);
    expect(alertStage(night, false)).toBe('caregiver');
  });
});

describe('offline banner (FR-D1-4)', () => {
  const now = at(D, '12:00');
  it('shows only after the device has been offline for 10 minutes', () => {
    expect(offlineBanner({ online: true, lastSeenAt: at(D, '09:00') }, now)).toBe(false);
    expect(offlineBanner({ online: false, lastSeenAt: at(D, '11:51') }, now)).toBe(false);
    expect(offlineBanner({ online: false, lastSeenAt: at(D, '11:50') }, now)).toBe(true);
    expect(offlineBanner({ online: false, lastSeenAt: null }, now)).toBe(true);
  });
});
