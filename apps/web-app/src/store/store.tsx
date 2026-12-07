import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ROUND_KEYS, roundId, type DateKey, type EscalationSettings, type RoundKey, type SkipReason } from '@yajai/contract';
import {
  addDays, addMinutes, dateKey, dayStart, escalationSteps, nextSlot, refillPlan, required, urgentCandidate,
  viewRound, type RoundFacts, type RoundView,
} from '@yajai/domain';
import type { Medication, Patient, RefillState, RoundRecord } from './demoTypes';
import { DEMO_START_MIN, ME, makeSeed, type AppData } from './seed';

const STORAGE_KEY = 'yajai-web-app-v2';

function load(): AppData {
  const fresh = makeSeed();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fresh;
    const saved = JSON.parse(raw) as AppData;
    // sample data is anchored to today; start over on a new day
    return saved.seedDate === fresh.seedDate ? saved : fresh;
  } catch {
    return fresh;
  }
}

export interface DayRound extends RoundView { id: string; pills: number; record?: RoundRecord }

/** Demo records → the facts the domain rules read. */
const toFacts = (rec?: RoundRecord): RoundFacts => ({
  outcome: rec?.outcome ?? null,
  outcomeAt: rec?.at ? new Date(rec.at) : null,
  snoozes: (rec?.snoozes ?? []).map((sn) => ({ role: sn.role, minutes: sn.minutes, at: new Date(sn.at) })),
});

export interface Urgent { rounds: DayRound[]; lastMissedId: string }

export interface ActivityItem {
  key: string;
  at: Date;
  title: string;
  detail: string;
  tone: 'ok' | 'late' | 'confirmed' | 'skipped' | 'missed' | 'urgent';
}

interface Store {
  data: AppData;
  now: Date;
  today: DateKey;
  me: string;
  /** Patient by id; throws if missing. Use findPatient for ids that come from the URL. */
  patient: (id: string) => Patient;
  findPatient: (id: string) => Patient | undefined;
  memberName: (patientId: string, memberId?: string) => string;
  medsOf: (patientId: string) => Medication[];
  roundsWithMeds: (patientId: string) => RoundKey[];
  dayRounds: (patientId: string, day: DateKey) => DayRound[];
  round: (patientId: string, date: string, round: RoundKey) => DayRound;
  urgent: (patientId: string) => Urgent | null;
  /** Refill state with nextSlot derived from the demo clock (the device dispenses at round start). */
  refill: (patientId: string) => RefillState;
  activity: (patientId: string) => ActivityItem[];
  // actions
  setClock: (min: number) => void;
  setActivePatient: (id: string) => void;
  confirmTaken: (patientId: string, date: string, round: RoundKey) => void;
  snooze: (patientId: string, date: string, round: RoundKey) => void;
  skip: (patientId: string, date: string, round: RoundKey, reason: SkipReason) => void;
  ackUrgent: (patientId: string, lastMissedId: string) => void;
  saveMed: (med: Medication) => void;
  deleteMed: (id: string) => void;
  finishRefill: (patientId: string) => void;
  setGroupDelay: (patientId: string, min: EscalationSettings['group']) => void;
  setHideDrugNames: (patientId: string, on: boolean) => void;
  reset: () => void;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<AppData>(load);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch { /* private mode: keep in memory */ }
  }, [data]);

  const today = data.seedDate;
  const now = useMemo(() => addMinutes(dayStart(today), data.clockMin), [today, data.clockMin]);

  const upsert = useCallback((rec: RoundRecord) => {
    setData((d) => {
      const rest = d.records.filter((r) => !(r.patientId === rec.patientId && r.date === rec.date && r.round === rec.round));
      const prev = d.records.find((r) => r.patientId === rec.patientId && r.date === rec.date && r.round === rec.round);
      return { ...d, records: [...rest, { ...prev, ...rec }] };
    });
  }, []);

  const store = useMemo<Store>(() => {
    const patient = (id: string) => required(data.patients.find((p) => p.id === id), `patient ${id}`);
    const memberName = (pid: string, mid?: string) => {
      if (!mid) return 'ระบบ';
      if (mid === ME) return 'น้องเอ';
      return patient(pid).members.find((m) => m.id === mid)?.name ?? mid;
    };
    const medsOf = (pid: string) => data.meds.filter((m) => m.patientId === pid);
    const roundsWithMeds = (pid: string) => ROUND_KEYS.filter((r) => medsOf(pid).some((m) => m.rounds.includes(r)));
    const recordOf = (pid: string, date: string, r: RoundKey) =>
      data.records.find((x) => x.patientId === pid && x.date === date && x.round === r);

    const round = (pid: string, date: string, r: RoundKey): DayRound => {
      const p = patient(pid);
      const record = recordOf(pid, date, r);
      const v = viewRound(now, date, p.schedule, r, data.settings[pid], toFacts(record));
      const pills = medsOf(pid).filter((m) => m.rounds.includes(r)).reduce((n, m) => n + m.perDose, 0);
      return { ...v, record, id: roundId(date, r), pills };
    };
    const dayRounds = (pid: string, day: DateKey) => roundsWithMeds(pid).map((r) => round(pid, day, r));

    /** Rounds that have closed (outcome or past close time), oldest first, over the last 7 days. */
    const closedRounds = (pid: string) => {
      const out: DayRound[] = [];
      for (let d = -6; d <= 0; d++) {
        for (const v of dayRounds(pid, addDays(today, d))) {
          if (v.state !== 'upcoming' && v.state !== 'alerting') out.push(v);
        }
      }
      return out.sort((a, b) => a.closeAt.getTime() - b.closeAt.getTime()).filter((v) => v.closeAt <= now || v.record?.outcome);
    };

    const urgent = (pid: string): Urgent | null => {
      const closed = closedRounds(pid);
      const candidate = urgentCandidate(closed.map((c) => ({ id: c.id, state: c.state })));
      if (!candidate) return null;
      if (data.urgentAcks[pid]?.lastMissedId === candidate.lastMissedRound) return null;
      const ids = new Set(candidate.rounds.map((c) => c.id));
      return { rounds: closed.filter((c) => ids.has(c.id)), lastMissedId: candidate.lastMissedRound };
    };

    const activity = (pid: string): ActivityItem[] => {
      const items: ActivityItem[] = [];
      const label = { morning: 'เช้า', noon: 'กลางวัน', evening: 'เย็น', bedtime: 'ก่อนนอน' } as const;
      const via = { device: 'กดรับยาที่ตัวเครื่อง', app: 'ผ่านแอป', line_private: 'ผ่าน LINE ส่วนตัว', line_group: 'ผ่านกลุ่ม LINE', system: '' } as const;
      const reasons = { doctor: 'หมอสั่งงด', hospital: 'อยู่โรงพยาบาล', away: 'ไม่อยู่บ้าน' } as const;
      for (const v of closedRounds(pid)) {
        const rec = v.record;
        const t = rec?.at ? new Date(rec.at) : v.closeAt;
        if (t > now) continue;
        const who = memberName(pid, rec?.by);
        switch (v.state) {
          case 'on_time': items.push({ key: v.id, at: t, tone: 'ok', title: `${label[v.round]} · กินแล้ว`, detail: via[rec?.via ?? 'device'] }); break;
          case 'late': items.push({ key: v.id, at: t, tone: 'late', title: `${label[v.round]} · กินช้า`, detail: via[rec?.via ?? 'device'] }); break;
          case 'confirmed': items.push({
            key: v.id, at: t, tone: 'confirmed', title: `${label[v.round]} · ผู้ดูแลยืนยัน`,
            detail: rec?.via === 'line_group' ? `${who} (กลุ่ม) ไปดูแล้วกดยืนยัน` : `โดย ${who} ${via[rec?.via ?? 'app']}`,
          }); break;
          case 'skipped': items.push({ key: v.id, at: t, tone: 'skipped', title: `${label[v.round]} · ข้าม`, detail: `เหตุผล: ${rec?.reason ? reasons[rec.reason] : '-'} · โดย ${who}` }); break;
          case 'missed': items.push({ key: v.id, at: t, tone: 'missed', title: `${label[v.round]} · พลาด`, detail: 'ไม่มีใครจัดการ ระบบปิดรอบอัตโนมัติ' }); break;
          default: break;
        }
      }
      const ack = data.urgentAcks[pid];
      if (ack && new Date(ack.at) <= now) {
        items.push({ key: `ack-${ack.lastMissedId}`, at: new Date(ack.at), tone: 'urgent', title: 'แจ้งด่วน: พลาด 2 รอบติด', detail: `${memberName(pid, ack.by)} ตรวจสอบแล้ว` });
      }
      return items.sort((a, b) => b.at.getTime() - a.at.getTime());
    };

    const refill = (pid: string): RefillState => {
      const r = data.refill[pid];
      return { ...r, nextSlot: nextSlot(refillPlan(medsOf(pid)), r.startDate, patient(pid).schedule, now) };
    };

    return {
      data, now, today, me: ME, patient, findPatient: (id) => data.patients.find((p) => p.id === id), memberName, medsOf, roundsWithMeds, dayRounds, round, urgent, activity, refill,
      setClock: (min) => setData((d) => ({ ...d, clockMin: Math.max(6 * 60, Math.min(23 * 60 + 59, Math.round(min))) })),
      setActivePatient: (id) => setData((d) => ({ ...d, activePatientId: id })),
      // a caregiver pressing "กินแล้ว (ลืมกด)" is always recorded as confirmed by that caregiver
      confirmTaken: (pid, date, r) => upsert({ patientId: pid, date, round: r, outcome: 'confirmed', at: now.toISOString(), by: ME, via: 'app' }),
      snooze: (pid, date, r) => upsert({ patientId: pid, date, round: r, snoozes: [...(recordOf(pid, date, r)?.snoozes ?? []), { role: 'caregiver', minutes: 15, at: now.toISOString() }] }),
      skip: (pid, date, r, reason) => upsert({ patientId: pid, date, round: r, outcome: 'skipped', reason, at: now.toISOString(), by: ME, via: 'app' }),
      ackUrgent: (pid, lastMissedId) => setData((d) => ({ ...d, urgentAcks: { ...d.urgentAcks, [pid]: { lastMissedId, at: now.toISOString(), by: ME } } })),
      saveMed: (med) => setData((d) => ({ ...d, meds: d.meds.some((m) => m.id === med.id) ? d.meds.map((m) => (m.id === med.id ? med : m)) : [...d.meds, med] })),
      deleteMed: (id) => setData((d) => ({ ...d, meds: d.meds.filter((m) => m.id !== id) })),
      finishRefill: (pid) => setData((d) => ({ ...d, refill: { ...d.refill, [pid]: { startDate: d.seedDate, nextSlot: 1 } } })),
      setGroupDelay: (pid, min) => setData((d) => ({ ...d, settings: { ...d.settings, [pid]: { ...d.settings[pid], group: min } } })),
      setHideDrugNames: (pid, on) => setData((d) => ({ ...d, settings: { ...d.settings, [pid]: { ...d.settings[pid], hideDrugNames: on } } })),
      reset: () => setData(makeSeed(dateKey(new Date()))),
    };
  }, [data, now, today, upsert]);

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside StoreProvider');
  return s;
}

export { DEMO_START_MIN, escalationSteps };
