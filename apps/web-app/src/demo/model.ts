/** Read-side of the demo data: every state comes from `@yajai/domain`, exactly as on the server. */
import { ROUND_KEYS, roundId, type DateKey, type RoundKey } from '@yajai/contract';
import {
  addDays, addMinutes, dayStart, nextSlot, refillPlan, required, urgentCandidate, viewRound,
  type RoundFacts, type RoundView,
} from '@yajai/domain';
import { m } from '../messages';
import { ME, type AppData } from './seed';
import type { Medication, Patient, RefillState, RoundRecord } from './types';

export interface DayRound extends RoundView { id: string; pills: number; record?: RoundRecord }
export interface DemoUrgent { rounds: DayRound[]; lastMissedId: string }
export interface ActivityItem {
  key: string;
  at: Date;
  title: string;
  detail: string;
  tone: 'ok' | 'late' | 'confirmed' | 'skipped' | 'missed' | 'urgent';
}

/** Demo records → the facts the domain rules read. */
export const toFacts = (rec?: RoundRecord): RoundFacts => ({
  outcome: rec?.outcome ?? null,
  outcomeAt: rec?.at ? new Date(rec.at) : null,
  snoozes: (rec?.snoozes ?? []).map((sn) => ({ role: sn.role, minutes: sn.minutes, at: new Date(sn.at) })),
});

export const demoNow = (d: AppData) => addMinutes(dayStart(d.seedDate), d.clockMin);
export const findPatient = (d: AppData, id: string) => d.patients.find((p) => p.id === id);
export const patientOf = (d: AppData, id: string): Patient => required(findPatient(d, id), `patient ${id}`);
export const medsOf = (d: AppData, pid: string): Medication[] => d.meds.filter((x) => x.patientId === pid);
export const roundsWithMeds = (d: AppData, pid: string): RoundKey[] =>
  ROUND_KEYS.filter((r) => medsOf(d, pid).some((x) => x.rounds.includes(r)));
export const recordOf = (d: AppData, pid: string, date: DateKey, r: RoundKey) =>
  d.records.find((x) => x.patientId === pid && x.date === date && x.round === r);

export function memberName(d: AppData, pid: string, mid?: string): string {
  if (!mid) return m.common.system;
  if (mid === ME) return m.demo.me;
  return patientOf(d, pid).members.find((x) => x.id === mid)?.name ?? mid;
}

export function demoRound(d: AppData, pid: string, date: DateKey, r: RoundKey): DayRound {
  const record = recordOf(d, pid, date, r);
  const v = viewRound(demoNow(d), date, patientOf(d, pid).schedule, r, d.settings[pid], toFacts(record));
  const pills = medsOf(d, pid).filter((x) => x.rounds.includes(r)).reduce((n, x) => n + x.perDose, 0);
  return { ...v, record, id: roundId(date, r), pills };
}

export const dayRounds = (d: AppData, pid: string, day: DateKey) => roundsWithMeds(d, pid).map((r) => demoRound(d, pid, day, r));

/** Rounds that have closed (outcome or past close time), oldest first, over the last 7 days. */
export function closedRounds(d: AppData, pid: string): DayRound[] {
  const now = demoNow(d);
  const out: DayRound[] = [];
  for (let i = -6; i <= 0; i++) {
    for (const v of dayRounds(d, pid, addDays(d.seedDate, i))) {
      if (v.state !== 'upcoming' && v.state !== 'alerting' && (v.closeAt <= now || v.record?.outcome)) out.push(v);
    }
  }
  return out.sort((a, b) => a.closeAt.getTime() - b.closeAt.getTime());
}

export function demoUrgent(d: AppData, pid: string): DemoUrgent | null {
  const closed = closedRounds(d, pid);
  const candidate = urgentCandidate(closed.map((c) => ({ id: c.id, state: c.state })));
  if (!candidate || d.urgentAcks[pid]?.lastMissedId === candidate.lastMissedRound) return null;
  const ids = new Set(candidate.rounds.map((c) => c.id));
  return { rounds: closed.filter((c) => ids.has(c.id)), lastMissedId: candidate.lastMissedRound };
}

/** Refill state with nextSlot derived from the demo clock (the device dispenses at round start). */
export function demoRefill(d: AppData, pid: string): RefillState {
  const r = d.refill[pid];
  return { ...r, nextSlot: nextSlot(refillPlan(medsOf(d, pid)), r.startDate, patientOf(d, pid).schedule, demoNow(d)) };
}

function activityOf(d: AppData, pid: string, v: DayRound): ActivityItem | null {
  const a = m.history.activity;
  const rec = v.record;
  const at = rec?.at ? new Date(rec.at) : v.closeAt;
  if (at > demoNow(d)) return null;
  const who = memberName(d, pid, rec?.by);
  const base = { key: v.id, at };
  switch (v.state) {
    case 'on_time': return { ...base, tone: 'ok', title: a.taken(v.round), detail: m.via[rec?.via ?? 'device'] };
    case 'late': return { ...base, tone: 'late', title: a.late(v.round), detail: m.via[rec?.via ?? 'device'] };
    case 'confirmed': return {
      ...base, tone: 'confirmed', title: a.confirmed(v.round),
      detail: rec?.via === 'line_group' ? a.groupConfirmed(who) : a.confirmedBy(who, m.via[rec?.via ?? 'app']),
    };
    case 'skipped': return { ...base, tone: 'skipped', title: a.skipped(v.round), detail: a.skippedBy(rec?.reason ? m.labels.skipReason[rec.reason] : '-', who) };
    case 'missed': return { ...base, tone: 'missed', title: a.missed(v.round), detail: a.missedDetail };
    default: return null;
  }
}

export function demoActivity(d: AppData, pid: string): ActivityItem[] {
  const items = closedRounds(d, pid).map((v) => activityOf(d, pid, v)).filter((x): x is ActivityItem => x !== null);
  const ack = d.urgentAcks[pid];
  if (ack && new Date(ack.at) <= demoNow(d)) {
    items.push({
      key: `ack-${ack.lastMissedId}`, at: new Date(ack.at), tone: 'urgent',
      title: m.history.activity.urgentTitle, detail: m.history.activity.urgentAcked(memberName(d, pid, ack.by)),
    });
  }
  return items.sort((a, b) => b.at.getTime() - a.at.getTime());
}
