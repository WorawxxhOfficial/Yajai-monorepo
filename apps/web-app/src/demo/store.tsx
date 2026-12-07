/**
 * Demo store: the actions the demo `ApiClient` applies, and the read side for the refill wizard that
 * stays on demo data until phase 3. Only bundled in VITE_DEMO=1 builds.
 */
import { useSyncExternalStore } from 'react';
import { type DateKey, type EscalationSettings, type RoundKey, type Schedule, type SkipReason } from '@yajai/contract';
import { dateKey } from '@yajai/domain';
import { demoData } from './data';
import {
  dayRounds, demoNow, demoRefill, demoRound, demoUrgent, findPatient, medsOf, memberName, patientOf,
  recordOf, roundsWithMeds, type DayRound, type DemoUrgent,
} from './model';
import { ME, makeSeed, type AppData } from './seed';
import type { Medication, Patient, RefillState, RoundRecord } from './types';

export type { DayRound };

function upsert(rec: RoundRecord) {
  demoData.set((d) => {
    const same = (r: RoundRecord) => r.patientId === rec.patientId && r.date === rec.date && r.round === rec.round;
    const prev = d.records.find(same);
    return { ...d, records: [...d.records.filter((r) => !same(r)), { ...prev, ...rec }] };
  });
}

const iso = () => demoNow(demoData.get()).toISOString();

export const demoActions = {
  setClock: (min: number) => demoData.set((d) => ({ ...d, clockMin: Math.max(6 * 60, Math.min(23 * 60 + 59, Math.round(min))) })),
  setActivePatient: (id: string) => demoData.set((d) => ({ ...d, activePatientId: id })),
  snooze: (pid: string, date: DateKey, r: RoundKey) => upsert({
    patientId: pid, date, round: r,
    snoozes: [...(recordOf(demoData.get(), pid, date, r)?.snoozes ?? []), { role: 'caregiver', minutes: 15, at: iso() }],
  }),
  skip: (pid: string, date: DateKey, r: RoundKey, reason: SkipReason) =>
    upsert({ patientId: pid, date, round: r, outcome: 'skipped', reason, at: iso(), by: ME, via: 'app' }),
  confirmTaken: (pid: string, date: DateKey, r: RoundKey) =>
    upsert({ patientId: pid, date, round: r, outcome: 'confirmed', at: iso(), by: ME, via: 'app' }),
  ackUrgent: (pid: string, lastMissedId: string) =>
    demoData.set((d) => ({ ...d, urgentAcks: { ...d.urgentAcks, [pid]: { lastMissedId, at: iso(), by: ME } } })),
  saveMed: (med: Medication) => demoData.set((d) => ({
    ...d, meds: d.meds.some((x) => x.id === med.id) ? d.meds.map((x) => (x.id === med.id ? med : x)) : [...d.meds, med],
  })),
  deleteMed: (id: string) => demoData.set((d) => ({ ...d, meds: d.meds.filter((x) => x.id !== id) })),
  finishRefill: (pid: string) => demoData.set((d) => ({ ...d, refill: { ...d.refill, [pid]: { startDate: d.seedDate, nextSlot: 1 } } })),
  patchEscalation: (pid: string, patch: Partial<EscalationSettings>) =>
    demoData.set((d) => ({ ...d, settings: { ...d.settings, [pid]: { ...d.settings[pid], ...patch } } })),
  setSchedule: (pid: string, schedule: Schedule) =>
    demoData.set((d) => ({ ...d, patients: d.patients.map((p) => (p.id === pid ? { ...p, schedule } : p)) })),
  removeMember: (pid: string, memberId: string) => demoData.set((d) => ({
    ...d, patients: d.patients.map((p) => (p.id === pid ? { ...p, members: p.members.filter((x) => x.id !== memberId) } : p)),
  })),
  reset: () => demoData.set(() => makeSeed(dateKey(new Date()))),
};

export interface Store {
  data: AppData;
  now: Date;
  today: DateKey;
  me: string;
  patient: (id: string) => Patient;
  findPatient: (id: string) => Patient | undefined;
  memberName: (patientId: string, memberId?: string) => string;
  medsOf: (patientId: string) => Medication[];
  roundsWithMeds: (patientId: string) => RoundKey[];
  dayRounds: (patientId: string, day: DateKey) => DayRound[];
  round: (patientId: string, date: DateKey, round: RoundKey) => DayRound;
  urgent: (patientId: string) => DemoUrgent | null;
  refill: (patientId: string) => RefillState;
}

export function useStore(): Store & typeof demoActions {
  const d = useSyncExternalStore(demoData.subscribe, demoData.get);
  return {
    data: d, now: demoNow(d), today: d.seedDate, me: ME,
    patient: (id) => patientOf(d, id),
    findPatient: (id) => findPatient(d, id),
    memberName: (pid, mid) => memberName(d, pid, mid),
    medsOf: (pid) => medsOf(d, pid),
    roundsWithMeds: (pid) => roundsWithMeds(d, pid),
    dayRounds: (pid, day) => dayRounds(d, pid, day),
    round: (pid, date, r) => demoRound(d, pid, date, r),
    urgent: (pid) => demoUrgent(d, pid),
    refill: (pid) => demoRefill(d, pid),
    ...demoActions,
  };
}
