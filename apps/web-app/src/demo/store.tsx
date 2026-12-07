/**
 * Demo store: the actions the demo `ApiClient` applies, and the read side for the demo clock bar.
 * Only bundled in VITE_DEMO=1 builds.
 */
import { useSyncExternalStore } from 'react';
import { type DateKey, type EscalationSettings, type RoundKey, type RoundOutcome, type Schedule, type SkipReason } from '@yajai/contract';
import { dateKey } from '@yajai/domain';
import { demoData } from './data';
import { demoNow, recordOf } from './model';
import { ME, makeSeed, type AppData } from './seed';
import type { Medication, RoundRecord } from './types';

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
  taken: (pid: string, date: DateKey, r: RoundKey, outcome: RoundOutcome) =>
    upsert({ patientId: pid, date, round: r, outcome, at: iso(), by: ME, via: 'device' }),
  deletePatient: (pid: string) => demoData.set((d) => {
    const patients = d.patients.filter((p) => p.id !== pid);
    return { ...d, patients, meds: d.meds.filter((x) => x.patientId !== pid), activePatientId: patients[0]?.id ?? d.activePatientId };
  }),
  confirmTaken: (pid: string, date: DateKey, r: RoundKey) =>
    upsert({ patientId: pid, date, round: r, outcome: 'confirmed', at: iso(), by: ME, via: 'app' }),
  ackUrgent: (pid: string, lastMissedId: string) =>
    demoData.set((d) => ({ ...d, urgentAcks: { ...d.urgentAcks, [pid]: { lastMissedId, at: iso(), by: ME } } })),
  saveMed: (med: Medication) => demoData.set((d) => ({
    ...d, meds: d.meds.some((x) => x.id === med.id) ? d.meds.map((x) => (x.id === med.id ? med : x)) : [...d.meds, med],
  })),
  deleteMed: (id: string) => demoData.set((d) => ({ ...d, meds: d.meds.filter((x) => x.id !== id) })),
  /** pair (`deviceId`) or unpair (null) a patient's device */
  setDevice: (pid: string, deviceId: string | null, lastSeen: string) => demoData.set((d) => ({
    ...d,
    patients: d.patients.map((p) => (p.id === pid ? { ...p, deviceId } : p)),
    devices: deviceId ? { ...d.devices, [deviceId]: { online: true, lastSeen, slot: 0, trayHasPills: false, fw: '0.1.0' } } : d.devices,
  })),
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

/** The demo data, re-rendering on every change (the demo clock bar). */
export const useDemoData = (): AppData => useSyncExternalStore(demoData.subscribe, demoData.get);
