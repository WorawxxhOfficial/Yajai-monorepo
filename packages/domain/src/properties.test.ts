/** Property tests for the invariants AGENTS.md asks for: permissions, round outcomes, caps, slots, time. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ACTIONS, ALERT_CAPS, DEFAULT_ESCALATION, DEFAULT_SCHEDULE, GROUP_DELAYS, MEMBER_ROLES, PERMISSIONS, PILL_SLOTS,
  ROUND_KEYS, ROUND_OUTCOMES, type RecipientKind, type RoundOutcome, type Schedule,
} from '@yajai/contract';
import {
  addDays, addMinutes, ALLOWED_TRANSITIONS, at, can, dateKey, decideOutcome, escalationSteps, fmtTime, fromMinutes,
  isValidSchedule, remainingRounds, roundCloseAt, roundStart, slotFor, slotInfo, slotStates, STEP_RECIPIENTS,
  viewRound, type SnoozeFact,
} from './index';

const dateArb = fc.integer({ min: 0, max: 3650 }).map((d) => addDays('2025-01-01', d));
const clockArb = fc.integer({ min: 0, max: 1439 }).map(fromMinutes);
const roundArb = fc.constantFrom(...ROUND_KEYS);

/** Valid schedules: four increasing times, 60+ minutes apart, overnight gap included. */
const scheduleArb: fc.Arbitrary<Schedule> = fc
  .tuple(fc.integer({ min: 0, max: 600 }), fc.integer({ min: 60, max: 300 }), fc.integer({ min: 60, max: 300 }), fc.integer({ min: 60, max: 300 }))
  .map(([m, a, b, c]) => ({ morning: fromMinutes(m), noon: fromMinutes(m + a), evening: fromMinutes(m + a + b), bedtime: fromMinutes(m + a + b + c) }))
  .filter(isValidSchedule);

const settingsArb = fc.record({
  group: fc.constantFrom(...GROUP_DELAYS),
  nightStart: clockArb,
  nightEnd: clockArb,
}).map((x) => ({ ...DEFAULT_ESCALATION, ...x }));

describe('permissions (BRD 9.4)', () => {
  it('can() follows the matrix for every role, action and claim state', () => {
    fc.assert(fc.property(fc.constantFrom(...MEMBER_ROLES), fc.constantFrom(...ACTIONS), fc.boolean(), (role, action, isClaimer) => {
      const grant = PERMISSIONS[action][role];
      expect(can(role, action, { isClaimer })).toBe(grant === 'yes' || (grant === 'if_claimer' && isClaimer));
    }));
  });

  it('group members can only claim, and confirm what they claimed', () => {
    fc.assert(fc.property(fc.constantFrom(...ACTIONS), fc.boolean(), (action, isClaimer) => {
      const allowed = can('group', action, { isClaimer });
      expect(allowed).toBe(action === 'claim' || (action === 'confirm' && isClaimer));
    }));
  });

  it('patients and caregivers share only "view"', () => {
    const shared = ACTIONS.filter((a) => can('patient', a) && can('caregiver', a));
    expect(shared).toEqual(['view']);
  });
});

describe('round outcomes (BRD 4.1)', () => {
  const storedArb = fc.option(fc.constantFrom(...ROUND_OUTCOMES), { nil: null });
  const reqArb = fc.constantFrom('take', 'confirm', 'skip', 'close' as const);

  it('only ever produces an allowed transition', () => {
    fc.assert(fc.property(dateArb, scheduleArb, roundArb, storedArb, reqArb, fc.integer({ min: -300, max: 2000 }),
      (date, schedule, round, stored, req, offset) => {
        const now = addMinutes(roundStart(date, schedule, round), offset);
        const v = viewRound(now, date, schedule, round, DEFAULT_ESCALATION, { outcome: stored, outcomeAt: null, snoozes: [] });
        const d = decideOutcome(v, req, now);
        if (!d.ok) return;
        const from: 'open' | RoundOutcome = stored ?? 'open';
        expect(ALLOWED_TRANSITIONS[from]).toContain(d.value.outcome);
        if (d.value.outcome === 'missed') expect(now >= v.closeAt).toBe(true);
        if (req === 'confirm' && (stored === 'missed' || (!stored && now >= v.closeAt))) expect(d.value).toEqual({ outcome: 'confirmed', backfill: true });
      }));
  });

  it('never changes a final outcome other than missed', () => {
    fc.assert(fc.property(fc.constantFrom('on_time', 'late', 'confirmed', 'skipped' as const), reqArb, fc.integer({ min: -60, max: 3000 }),
      (stored, req, offset) => {
        const date = '2026-12-06';
        const now = addMinutes(roundStart(date, DEFAULT_SCHEDULE, 'noon'), offset);
        const v = viewRound(now, date, DEFAULT_SCHEDULE, 'noon', DEFAULT_ESCALATION, { outcome: stored, outcomeAt: null, snoozes: [] });
        expect(decideOutcome(v, req, now).ok).toBe(false);
      }));
  });
});

describe('escalation caps and close time (BRD 4.3, 4.4)', () => {
  const snoozesArb = (date: string, schedule: Schedule, round: (typeof ROUND_KEYS)[number]) => {
    const start = roundStart(date, schedule, round);
    const one = (role: SnoozeFact['role'], minutes: number) =>
      fc.integer({ min: 0, max: 119 }).map((m): SnoozeFact => ({ role, minutes, at: addMinutes(start, m) }));
    return fc.tuple(fc.array(one('patient', 10), { maxLength: 2 }), fc.array(one('caregiver', 15), { maxLength: 1 }))
      .map(([p, c]) => [...p, ...c]);
  };

  it('never schedules more reminders than the cap, never past the close, and never moves the close', () => {
    const caseArb = fc.tuple(dateArb, scheduleArb, roundArb, settingsArb)
      .chain(([date, schedule, round, s]) => snoozesArb(date, schedule, round).map((snoozes) => ({ date, schedule, round, s, snoozes })));
    fc.assert(fc.property(caseArb, ({ date, schedule, round, s, snoozes }) => {
      const steps = escalationSteps(date, schedule, round, s, snoozes);
      const close = roundCloseAt(date, schedule, round, s);
      const last = steps[steps.length - 1];
      expect(last.kind).toBe('close');
      expect(last.at).toEqual(close);
      const counts: Record<RecipientKind, number> = { patient: 0, caregiver: 0, group: 0 };
      for (const st of steps.slice(0, -1)) {
        expect(st.at < close).toBe(true);
        if (st.suppressed) continue;
        for (const r of STEP_RECIPIENTS[st.kind]) counts[r]++;
      }
      for (const k of Object.keys(counts) as RecipientKind[]) expect(counts[k]).toBeLessThanOrEqual(ALERT_CAPS[k]);
    }), { numRuns: 300 });
  });

  it('closes a round before the next one starts (no double dose, G3)', () => {
    fc.assert(fc.property(dateArb, scheduleArb, roundArb, (date, schedule, round) => {
      const close = roundCloseAt(date, schedule, round, DEFAULT_ESCALATION);
      const i = ROUND_KEYS.indexOf(round);
      const next = i < 3 ? roundStart(date, schedule, ROUND_KEYS[i + 1]) : roundStart(addDays(date, 1), schedule, 'morning');
      expect(close <= addMinutes(next, -30)).toBe(true);
      expect(close > roundStart(date, schedule, round)).toBe(true);
    }));
  });
});

describe('slot arithmetic (BRD 3, 4.8)', () => {
  it('slotFor and slotInfo are inverses for every slot', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: PILL_SLOTS }), dateArb, (slot, start) => {
      const info = slotInfo(slot, start);
      expect(slotFor(info.dayIndex, info.round)).toBe(slot);
      expect(info.date).toBe(addDays(start, info.dayIndex));
    }));
  });

  it('slot states cover 28 slots and keep plan slots in order', () => {
    const planArb = fc.uniqueArray(fc.integer({ min: 1, max: PILL_SLOTS })).map((a) => a.sort((x, y) => x - y));
    fc.assert(fc.property(planArb, fc.integer({ min: 1, max: PILL_SLOTS + 1 }), (plan, next) => {
      const st = slotStates(plan, next);
      expect(st).toHaveLength(PILL_SLOTS);
      expect(st.filter((s) => s !== 'empty')).toHaveLength(plan.length);
      expect(st.filter((s) => s === 'next').length).toBeLessThanOrEqual(1);
    }));
  });

  it('remaining rounds never go up as time passes', () => {
    const planArb = fc.uniqueArray(fc.integer({ min: 1, max: PILL_SLOTS })).map((a) => a.sort((x, y) => x - y));
    fc.assert(fc.property(planArb, scheduleArb, fc.integer({ min: 0, max: 12000 }), fc.integer({ min: 0, max: 600 }), (plan, schedule, a, b) => {
      const start = '2026-12-01';
      const t0 = addMinutes(at(start, '00:00'), a);
      expect(remainingRounds(plan, start, schedule, addMinutes(t0, b))).toBeLessThanOrEqual(remainingRounds(plan, start, schedule, t0));
    }));
  });
});

describe('Bangkok time round trip', () => {
  it('reads back the same Thai date and clock time', () => {
    fc.assert(fc.property(dateArb, clockArb, (date, clock) => {
      const i = at(date, clock);
      expect(dateKey(i)).toBe(date);
      expect(fmtTime(i)).toBe(clock);
    }));
  });
});
