import { describe, expect, it } from 'vitest';
import { DEFAULT_ESCALATION, DEFAULT_SCHEDULE, PERMISSIONS } from '@yajai/contract';
import {
  activeClaimant, activeUrgent, addMinutes, adherence, canAny, loginLockedUntil, sessionExpiry, sessionNeedsRenewal, applySnoozes, at, can, claimStatus, decideClaim, decideGroupConfirm,
  decideOutcome, decideSnooze, escalationSteps, fmtPercent, fmtTime, groupRoundSummary, isLowStock, isValidSchedule,
  medsForRound, missedStreak, needsGroupCloseMessage, nextSlot, notificationKey, pillsForRound, refillDueDate, refillPlan,
  remainingRounds, shouldNotifyGroupOnTaken, shouldRaiseUrgent, slotFor, slotInfo, slotCheck, slotLoad, slotLoads, slotOfRound,
  slotStates, snoozedUntil, STEP_CHANNELS, STEP_RECIPIENTS, stepsToSend, takenNoteDue, trayTimeoutDue, underCap, urgentCandidate, urgentRenotifyDue, urgentToGroup,
  validateSchedule, viewRound, type RoundFacts, type SnoozeFact,
} from './index';

const D = '2026-12-06';
const S = DEFAULT_SCHEDULE;
const E = DEFAULT_ESCALATION;
const t = (hhmm: string, date = D) => at(date, hhmm);
const facts = (f: Partial<RoundFacts>): RoundFacts => ({ outcome: null, outcomeAt: null, snoozes: [], ...f });
const noon = (now: Date, f: Partial<RoundFacts> = {}) => viewRound(now, D, S, 'noon', E, facts(f));
const sn = (role: SnoozeFact['role'], minutes: number, hhmm: string): SnoozeFact => ({ role, minutes, at: t(hhmm) });

describe('snooze (BRD 4.4)', () => {
  it('lets the patient snooze 10 minutes up to twice per round', () => {
    const first = decideSnooze(noon(t('12:05')), 'patient', t('12:05'));
    expect(first).toEqual({ ok: true, value: { minutes: 10, until: t('12:15') } });
    const twice = noon(t('12:20'), { snoozes: [sn('patient', 10, '12:05'), sn('patient', 10, '12:16')] });
    expect(decideSnooze(twice, 'patient', t('12:20'))).toEqual({ ok: false, code: 'SNOOZE_LIMIT_REACHED' });
  });

  it('lets caregivers snooze 15 minutes once per round, separately from the patient', () => {
    const v = noon(t('12:25'), { snoozes: [sn('patient', 10, '12:05'), sn('patient', 10, '12:16')] });
    expect(decideSnooze(v, 'caregiver', t('12:25'))).toEqual({ ok: true, value: { minutes: 15, until: t('12:40') } });
    const used = noon(t('12:45'), { snoozes: [sn('caregiver', 15, '12:25')] });
    expect(decideSnooze(used, 'caregiver', t('12:45'))).toEqual({ ok: false, code: 'SNOOZE_LIMIT_REACHED' });
  });

  it('refuses before the round starts and after it closes or has an outcome', () => {
    expect(decideSnooze(noon(t('11:50')), 'patient', t('11:50'))).toEqual({ ok: false, code: 'ROUND_NOT_OPEN' });
    expect(decideSnooze(noon(t('14:00')), 'patient', t('14:00'))).toEqual({ ok: false, code: 'ROUND_ALREADY_CLOSED' });
    expect(decideSnooze(noon(t('12:30'), { outcome: 'on_time' }), 'caregiver', t('12:30')).ok).toBe(false);
  });

  it('shifts only the steps that had not fired, and never the close time', () => {
    const steps = escalationSteps(D, S, 'noon', E, [sn('caregiver', 15, '12:22')]);
    expect(steps.map((s) => `${s.time}:${s.kind}`)).toEqual([
      '12:00:device', '12:10:repeat', '12:20:caregiver', '12:45:group', '13:15:final', '14:00:close',
    ]);
  });

  it('applies several snoozes in time order and drops steps pushed past the close', () => {
    const times = applySnoozes([t('12:10'), t('12:20')], [sn('patient', 10, '12:12'), sn('patient', 10, '12:05')]);
    expect(times.map(fmtTime)).toEqual(['12:30', '12:40']);
    const tight = { ...S, evening: '19:00', bedtime: '20:00' }; // evening closes 19:30
    const steps = escalationSteps(D, tight, 'evening', E, [{ role: 'caregiver', minutes: 15, at: at(D, '19:05') }]);
    expect(steps.map((s) => s.kind)).toEqual(['device', 'repeat', 'close']);
  });

  it('re-checks the night window after shifting', () => {
    const late = { ...S, bedtime: '21:20' };
    const steps = escalationSteps(D, late, 'bedtime', E, [{ role: 'caregiver', minutes: 15, at: at(D, '21:45') }]);
    const group = steps.find((s) => s.kind === 'group');
    expect(group?.time).toBe('22:05');
    expect(group?.suppressed).toBe(true);
  });

  it('reports the end of the latest snooze', () => {
    expect(snoozedUntil([])).toBeNull();
    expect(snoozedUntil([sn('patient', 10, '12:05'), sn('patient', 10, '12:16')])).toEqual(t('12:26'));
    expect(noon(t('12:06'), { snoozes: [sn('patient', 10, '12:05')] }).snoozedUntil).toEqual(t('12:15'));
  });
});

describe('outcome changes (BRD 4.1)', () => {
  it('records take as on time or late, and allows taking up to 30 minutes early (FR-P-1)', () => {
    expect(decideOutcome(noon(t('12:10')), 'take', t('12:10'))).toEqual({ ok: true, value: { outcome: 'on_time', backfill: false } });
    expect(decideOutcome(noon(t('12:45')), 'take', t('12:45'))).toEqual({ ok: true, value: { outcome: 'late', backfill: false } });
    expect(decideOutcome(noon(t('11:30')), 'take', t('11:30')).ok).toBe(true);
    expect(decideOutcome(noon(t('11:29')), 'take', t('11:29'))).toEqual({ ok: false, code: 'ROUND_NOT_OPEN' });
    expect(decideOutcome(noon(t('14:00')), 'take', t('14:00'))).toEqual({ ok: false, code: 'ROUND_ALREADY_CLOSED' });
  });

  it('lets a caregiver confirm an alerting round, but not one that has not started', () => {
    expect(decideOutcome(noon(t('12:30')), 'confirm', t('12:30'))).toEqual({ ok: true, value: { outcome: 'confirmed', backfill: false } });
    expect(decideOutcome(noon(t('11:00')), 'confirm', t('11:00'))).toEqual({ ok: false, code: 'ROUND_NOT_OPEN' });
  });

  it('refuses a second outcome with ROUND_ALREADY_CLOSED (FR-D2-5)', () => {
    for (const outcome of ['on_time', 'late', 'confirmed', 'skipped'] as const) {
      const v = noon(t('12:30'), { outcome });
      for (const req of ['take', 'confirm', 'skip', 'close'] as const) {
        expect(decideOutcome(v, req, t('12:30'))).toEqual({ ok: false, code: 'ROUND_ALREADY_CLOSED' });
      }
    }
  });

  it('allows missed → confirmed within 24 hours of the close, recorded as a backfill', () => {
    const stored = noon(t('18:00'), { outcome: 'missed' });
    expect(decideOutcome(stored, 'confirm', t('18:00'))).toEqual({ ok: true, value: { outcome: 'confirmed', backfill: true } });
    const unwritten = noon(t('14:05'));
    expect(decideOutcome(unwritten, 'confirm', t('14:05'))).toEqual({ ok: true, value: { outcome: 'confirmed', backfill: true } });
    expect(decideOutcome(stored, 'confirm', t('14:00', '2026-12-07')).ok).toBe(true);
    expect(decideOutcome(stored, 'confirm', t('14:01', '2026-12-07'))).toEqual({ ok: false, code: 'BACKFILL_WINDOW_PASSED' });
  });

  it('allows skipping until the close, also before the round starts', () => {
    expect(decideOutcome(noon(t('09:00')), 'skip', t('09:00'))).toEqual({ ok: true, value: { outcome: 'skipped', backfill: false } });
    expect(decideOutcome(noon(t('14:00')), 'skip', t('14:00'))).toEqual({ ok: false, code: 'ROUND_ALREADY_CLOSED' });
  });

  it('closes as missed only at or after the close time', () => {
    expect(decideOutcome(noon(t('13:59')), 'close', t('13:59'))).toEqual({ ok: false, code: 'ROUND_NOT_OPEN' });
    expect(decideOutcome(noon(t('14:00')), 'close', t('14:00'))).toEqual({ ok: true, value: { outcome: 'missed', backfill: false } });
    expect(decideOutcome(noon(t('14:00'), { outcome: 'missed' }), 'close', t('14:00')).ok).toBe(false);
  });
});

describe('notifications (BRD 4.3)', () => {
  it('sends each step to the recipients in the table', () => {
    expect(STEP_RECIPIENTS.caregiver).toEqual(['caregiver']);
    expect(STEP_RECIPIENTS.close).toEqual([]);
  });

  it('caps reminders per recipient per round: patient 2, caregiver 3, group 1 (rule 4)', () => {
    expect(underCap('patient', 1)).toBe(true);
    expect(underCap('patient', 2)).toBe(false);
    expect(underCap('caregiver', 2)).toBe(true);
    expect(underCap('caregiver', 3)).toBe(false);
    expect(underCap('group', 0)).toBe(true);
    expect(underCap('group', 1)).toBe(false);
  });

  it('builds one idempotency key per (patient, date, round, step, recipient) (rule 7)', () => {
    expect(notificationKey('p1', D, 'noon', 'group', 'G1')).toBe('p1|2026-12-06|noon|group|G1');
  });

  it('closes out a group thread once the round has an outcome (rule 1)', () => {
    expect(needsGroupCloseMessage('on_time', true)).toBe(true);
    expect(needsGroupCloseMessage('missed', true)).toBe(true);
    expect(needsGroupCloseMessage('on_time', false)).toBe(false);
    expect(needsGroupCloseMessage(null, true)).toBe(false);
  });

  it('tells the group a round was taken only when the setting is on (rule 5)', () => {
    expect(shouldNotifyGroupOnTaken(E, 'on_time')).toBe(false);
    const on = { notifyGroupOnTaken: true };
    expect(shouldNotifyGroupOnTaken(on, 'late')).toBe(true);
    expect(shouldNotifyGroupOnTaken(on, 'confirmed')).toBe(true);
    expect(shouldNotifyGroupOnTaken(on, 'skipped')).toBe(false);
    expect(shouldNotifyGroupOnTaken(on, 'missed')).toBe(false);
  });

  it('sends each step on the channels in the table: device by push, repeat by LINE, caregivers by both', () => {
    expect(STEP_CHANNELS.device).toEqual(['push']);
    expect(STEP_CHANNELS.repeat).toEqual(['line']);
    expect(STEP_CHANNELS.final).toEqual(['line', 'push']);
    expect(STEP_CHANNELS.group).toEqual(['line']);
  });

  it('writes only the newest due step per recipient kind, once (rule 7, BRD Q23)', () => {
    const due = (until: string) => escalationSteps(D, S, 'noon', E).filter((st) => st.kind !== 'close' && st.at <= t(until));
    const kinds = (until: string, written: string[] = []) => stepsToSend(due(until), new Set(written)).map((st) => st.kind);
    expect(kinds('12:00')).toEqual(['device']);
    expect(kinds('12:10', ['device'])).toEqual(['repeat']);
    expect(kinds('12:10', ['device', 'repeat'])).toEqual([]);
    // server was down from 11:59 to 12:40: one message per recipient kind, not the whole ladder
    expect(kinds('12:40')).toEqual(['repeat', 'caregiver', 'group']);
    expect(kinds('13:00', ['device', 'repeat', 'caregiver', 'group'])).toEqual(['final']);
    expect(kinds('13:00', ['device', 'repeat', 'caregiver', 'group', 'final'])).toEqual([]);
  });

  it('sends a taken note only within 30 minutes of the outcome (BRD Q24)', () => {
    expect(takenNoteDue(t('12:05'), t('12:05'))).toBe(true);
    expect(takenNoteDue(t('12:05'), t('12:35'))).toBe(true);
    expect(takenNoteDue(t('12:05'), t('12:36'))).toBe(false);
    expect(takenNoteDue(t('12:05'), t('12:04'))).toBe(false);
  });

  it('never puts drug names in group messages unless allowed, and never notes (rule 6)', () => {
    const meds = [
      { name: 'ยาลดความดัน', perDose: 1, rounds: ['noon' as const], note: 'ความดันสูง' },
      { name: 'ยาเบาหวาน', perDose: 2, rounds: ['noon' as const, 'evening' as const] },
    ];
    expect(groupRoundSummary(meds, 'noon', { hideDrugNames: true })).toEqual({ pills: 3, drugNames: null });
    const shown = groupRoundSummary(meds, 'noon', { hideDrugNames: false });
    expect(shown).toEqual({ pills: 3, drugNames: ['ยาลดความดัน', 'ยาเบาหวาน'] });
    expect(JSON.stringify(shown)).not.toContain('ความดันสูง');
  });
});

describe('group claims (BRD 4.5)', () => {
  const v = noon(t('12:35'));
  it('gives the claim to the first person and refuses others while it is active', () => {
    const first = decideClaim(v, null, 'U-somsri', t('12:35'));
    expect(first).toEqual({ ok: true, value: { lineUserId: 'U-somsri', at: t('12:35') } });
    const claim = { lineUserId: 'U-somsri', at: t('12:35') };
    expect(decideClaim(noon(t('12:40')), claim, 'U-other', t('12:40'))).toEqual({ ok: false, code: 'CLAIMED_BY_SOMEONE_ELSE' });
    expect(decideClaim(noon(t('12:40')), claim, 'U-somsri', t('12:40')).ok).toBe(true);
  });

  it('releases the claim after 30 minutes without a confirm', () => {
    const claim = { lineUserId: 'U-somsri', at: t('12:35') };
    expect(claimStatus(null, t('12:35'))).toBe('none');
    expect(claimStatus(claim, t('13:04'))).toBe('active');
    expect(claimStatus(claim, t('13:05'))).toBe('lapsed');
    expect(activeClaimant(claim, t('13:05'))).toBeNull();
    expect(decideClaim(noon(t('13:05')), claim, 'U-other', t('13:05')).ok).toBe(true);
  });

  it('lets only the active claimant confirm from the group', () => {
    const claim = { lineUserId: 'U-somsri', at: t('12:35') };
    expect(decideGroupConfirm(noon(t('12:50')), claim, 'U-somsri', t('12:50'))).toEqual({ ok: true, value: true });
    expect(decideGroupConfirm(noon(t('12:50')), claim, 'U-other', t('12:50'))).toEqual({ ok: false, code: 'CLAIMED_BY_SOMEONE_ELSE' });
    expect(decideGroupConfirm(noon(t('13:10')), claim, 'U-somsri', t('13:10'))).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(decideGroupConfirm(noon(t('12:50')), null, 'U-other', t('12:50'))).toEqual({ ok: false, code: 'FORBIDDEN' });
  });

  it('refuses claims and confirms on closed rounds', () => {
    expect(decideClaim(noon(t('14:00')), null, 'U-x', t('14:00'))).toEqual({ ok: false, code: 'ROUND_ALREADY_CLOSED' });
    expect(decideClaim(noon(t('12:40'), { outcome: 'on_time' }), null, 'U-x', t('12:40')).ok).toBe(false);
    expect(decideGroupConfirm(noon(t('14:00')), null, 'U-x', t('14:00'))).toEqual({ ok: false, code: 'ROUND_ALREADY_CLOSED' });
  });

  it('lets caregivers confirm without claiming (permission matrix)', () => {
    expect(can('caregiver', 'confirm')).toBe(true);
    expect(can('group', 'confirm')).toBe(false);
    expect(can('group', 'confirm', { isClaimer: true })).toBe(true);
  });
});

describe('urgent alerts (BRD 4.6)', () => {
  const r = (id: string, state: 'missed' | 'on_time' | 'skipped' | 'late') => ({ id, state });

  it('raises when the two newest closed rounds are missed, ignoring skipped rounds', () => {
    expect(urgentCandidate([r('a', 'on_time'), r('b', 'missed'), r('c', 'missed')]))
      .toEqual({ lastMissedRound: 'c', rounds: [r('b', 'missed'), r('c', 'missed')] });
    expect(urgentCandidate([r('a', 'missed'), r('b', 'skipped'), r('c', 'missed')])?.lastMissedRound).toBe('c');
    expect(urgentCandidate([r('a', 'missed'), r('b', 'on_time'), r('c', 'missed')])).toBeNull();
    expect(urgentCandidate([r('c', 'missed')])).toBeNull();
    expect(missedStreak([r('a', 'missed'), r('b', 'missed'), r('c', 'missed')])).toHaveLength(3);
  });

  it('raises once per streak, keyed by the newest missed round', () => {
    const c = urgentCandidate([r('b', 'missed'), r('c', 'missed')]);
    expect(shouldRaiseUrgent(c, [])).toBe(true);
    expect(shouldRaiseUrgent(c, [{ lastMissedRound: 'c' }])).toBe(false);
    expect(shouldRaiseUrgent(null, [])).toBe(false);
    const longer = urgentCandidate([r('b', 'missed'), r('c', 'missed'), r('d', 'missed')]);
    expect(shouldRaiseUrgent(longer, [{ lastMissedRound: 'c' }])).toBe(true);
  });

  it('renotifies every 60 minutes, at most twice, until acknowledged', () => {
    const base = { lastMissedRound: 'c', raisedAt: t('21:00'), renotifyCount: 0, ackedAt: null };
    expect(urgentRenotifyDue(base, t('21:59'))).toBe(false);
    expect(urgentRenotifyDue(base, t('22:00'))).toBe(true);
    expect(urgentRenotifyDue({ ...base, renotifyCount: 1 }, t('22:30'))).toBe(false);
    expect(urgentRenotifyDue({ ...base, renotifyCount: 1 }, t('23:00'))).toBe(true);
    expect(urgentRenotifyDue({ ...base, renotifyCount: 2 }, t('23:59'))).toBe(false);
    expect(urgentRenotifyDue({ ...base, ackedAt: t('21:10') }, t('22:00'))).toBe(false);
  });

  it('shows the newest unacknowledged alert', () => {
    const a = { lastMissedRound: 'c', raisedAt: t('21:00'), renotifyCount: 0, ackedAt: null };
    const b = { lastMissedRound: 'd', raisedAt: t('23:00'), renotifyCount: 0, ackedAt: null };
    expect(activeUrgent([a, b])).toBe(b);
    expect(activeUrgent([a, { ...b, ackedAt: t('23:05') }])).toBe(a);
    expect(activeUrgent([])).toBeNull();
  });

  it('tells the group only outside the night window (Q1)', () => {
    expect(urgentToGroup(t('21:00'), E)).toBe(true);
    expect(urgentToGroup(t('23:00'), E)).toBe(false);
  });
});

describe('tray timeout (BRD 4.7)', () => {
  it('notifies once when pills sit in the tray for more than 10 minutes', () => {
    const base = { dispensedAt: t('12:00'), pickedAt: null, notified: false };
    expect(trayTimeoutDue(base, t('12:10'))).toBe(false);
    expect(trayTimeoutDue(base, t('12:11'))).toBe(true);
    expect(trayTimeoutDue({ ...base, notified: true }, t('12:30'))).toBe(false);
    expect(trayTimeoutDue({ ...base, pickedAt: t('12:05') }, t('12:30'))).toBe(false);
    expect(trayTimeoutDue({ ...base, dispensedAt: null }, t('12:30'))).toBe(false);
  });
});

describe('slots and refill (BRD 4.8, FR-MED-3)', () => {
  const meds = [{ perDose: 1, rounds: ['morning' as const] }, { perDose: 2, rounds: ['morning' as const, 'evening' as const] }];

  it('maps slots to days and rounds', () => {
    expect(slotFor(0, 'morning')).toBe(1);
    expect(slotFor(6, 'bedtime')).toBe(28);
    expect(slotInfo(10, '2026-12-01')).toEqual({ dayIndex: 2, round: 'noon', date: '2026-12-03' });
    expect(slotOfRound('2026-12-01', '2026-12-03', 'noon')).toBe(10);
    expect(slotOfRound('2026-12-01', '2026-12-08', 'noon')).toBeNull();
    expect(slotOfRound('2026-12-01', '2026-11-30', 'noon')).toBeNull();
  });

  it('skips rounds without meds in the refill plan', () => {
    expect(refillPlan(meds)).toEqual([1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27]);
    expect(refillPlan([])).toEqual([]);
  });

  it('leaves day-1 rounds that already started empty when refilling (cycle starts on the refill day)', () => {
    const plan = refillPlan(meds, { startDate: D, schedule: S, refilledAt: t('10:00') });
    expect(plan.slice(0, 3)).toEqual([3, 5, 7]);
    expect(refillPlan(meds, { startDate: D, schedule: S, refilledAt: t('07:00') })[0]).toBe(1);
  });

  it('counts remaining rounds, low stock and the refill due date', () => {
    const plan = refillPlan(meds);
    const start = '2026-12-01';
    expect(remainingRounds(plan, start, S, t('07:00', start))).toBe(14);
    expect(remainingRounds(plan, start, S, t('19:00', '2026-12-04'))).toBe(6);
    expect(nextSlot(plan, start, S, t('19:00', '2026-12-04'))).toBe(17);
    expect(nextSlot(plan, start, S, t('23:00', '2026-12-07'))).toBe(29);
    expect(isLowStock(6, 6)).toBe(true);
    expect(isLowStock(7, 6)).toBe(false);
    expect(refillDueDate(plan, start)).toBe('2026-12-07');
    expect(refillDueDate([1, 5], start)).toBe('2026-12-02');
    expect(refillDueDate([], start)).toBeNull();
  });

  it('shows every slot state for the 7 × 4 grid', () => {
    const st = slotStates([1, 5, 9], 5);
    expect(st).toHaveLength(28);
    expect([st[0], st[1], st[4], st[8]]).toEqual(['dispensed', 'empty', 'next', 'filled']);
  });

  it('warns above 6 pills per slot and refuses above 8', () => {
    expect(pillsForRound(meds, 'morning')).toBe(3);
    expect(medsForRound(meds, 'evening')).toEqual([meds[1]]);
    expect([slotLoad(6), slotLoad(7), slotLoad(8), slotLoad(9)]).toEqual(['ok', 'crowded', 'crowded', 'overfilled']);
    expect(slotLoads(meds)).toEqual({ morning: 'ok', noon: 'ok', evening: 'ok', bedtime: 'ok' });
  });

  it('lists the rounds to refuse and to warn about, in day order', () => {
    const heavy = [{ perDose: 4, rounds: ['bedtime', 'noon'] as const }, { perDose: 4, rounds: ['noon', 'morning'] as const },
      { perDose: 1, rounds: ['noon'] as const }];
    expect(slotCheck(heavy)).toEqual({ over: ['noon'], crowded: [] });
    expect(slotCheck([...heavy, { perDose: 4, rounds: ['morning'] as const }])).toEqual({ over: ['noon'], crowded: ['morning'] });
    expect(slotCheck([])).toEqual({ over: [], crowded: [] });
  });
});

describe('adherence (BRD 4.9)', () => {
  it('ignores skipped and open rounds', () => {
    expect(adherence(['on_time', 'late', 'confirmed', 'missed', 'skipped', 'alerting', 'upcoming']))
      .toEqual({ taken: 3, total: 4, percent: 75 });
  });
  it('rounds to a whole percent', () => {
    expect(adherence(['on_time', 'on_time', 'missed']).percent).toBe(67);
  });
  it('shows "–" when nothing counts', () => {
    expect(adherence([]).percent).toBeNull();
    expect(adherence(['skipped', 'upcoming']).percent).toBeNull();
    expect(fmtPercent(null)).toBe('–');
    expect(fmtPercent(80)).toBe('80%');
  });
});

describe('schedule validation (FR-SET-2)', () => {
  it('accepts the default schedule', () => {
    expect(isValidSchedule(S)).toBe(true);
  });
  it('requires morning → bedtime order', () => {
    expect(validateSchedule({ ...S, noon: '07:00' })).toEqual([{ round: 'noon', kind: 'order' }]);
    expect(validateSchedule({ ...S, evening: '12:00' })).toContainEqual({ round: 'evening', kind: 'order' });
  });
  it('requires at least 60 minutes between rounds, overnight included', () => {
    expect(validateSchedule({ ...S, noon: '08:59' })).toEqual([{ round: 'noon', kind: 'gap' }]);
    expect(validateSchedule({ ...S, noon: '09:00' })).toEqual([]);
    expect(validateSchedule({ morning: '00:30', noon: '06:00', evening: '12:00', bedtime: '23:45' })).toEqual([{ round: 'morning', kind: 'gap' }]);
  });
});

describe('permissions (BRD 9.4)', () => {
  it('matches the BRD table', () => {
    expect(can('patient', 'take')).toBe(true);
    expect(can('caregiver', 'take')).toBe(false);
    expect(can('patient', 'confirm')).toBe(false);
    expect(can('caregiver', 'skip')).toBe(true);
    expect(can('group', 'claim')).toBe(true);
    expect(can('patient', 'claim')).toBe(false);
    expect(can('group', 'view')).toBe(false);
    expect(Object.keys(PERMISSIONS)).toHaveLength(16);
  });
});

describe('login lockout (FR-AUTH-1)', () => {
  const f = (...mins: number[]) => mins.map((m) => addMinutes(t('10:00'), m));
  it('locks for 15 minutes after the fifth failure within 15 minutes', () => {
    expect(loginLockedUntil(f(0, 1, 2, 3), t('10:04'))).toBeNull();
    expect(loginLockedUntil(f(0, 1, 2, 3, 14), t('10:15'))).toEqual(t('10:29'));
    expect(loginLockedUntil(f(0, 1, 2, 3, 14), t('10:29'))).toBeNull();
  });
  it('does not lock when five failures are spread over more than 15 minutes', () => {
    expect(loginLockedUntil(f(0, 4, 8, 12, 16), t('10:17'))).toBeNull();
    expect(loginLockedUntil(f(16, 0, 12, 4, 8, 17), t('10:18'))).toEqual(t('10:32'));
  });
});

describe('sessions (FR-AUTH-3)', () => {
  it('lasts 30 days and renews at most hourly', () => {
    expect(sessionExpiry(t('10:00'))).toEqual(addMinutes(t('10:00'), 30 * 24 * 60));
    expect(sessionNeedsRenewal(t('10:00'), t('10:59'))).toBe(false);
    expect(sessionNeedsRenewal(t('10:00'), t('11:00'))).toBe(true);
  });
});

describe('several roles (FR-ONB-1)', () => {
  it('allows an action when any role allows it', () => {
    expect(canAny(['caregiver', 'patient'], 'take')).toBe(true);
    expect(canAny(['caregiver', 'patient'], 'skip')).toBe(true);
    expect(canAny(['patient'], 'skip')).toBe(false);
    expect(canAny([], 'view')).toBe(false);
  });
});
