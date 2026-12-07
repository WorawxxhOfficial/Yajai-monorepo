import {
  DEFAULT_ESCALATION, DEFAULT_SCHEDULE, type DeviceStatus, type EscalationSettings, type Medication,
  type Patient, type RefillState, type RoundKey, type RoundRecord,
} from '@yajai/contract';
import { addDays, addMinutes, at, dateKey, roundStart, slotFor, startOfDay } from '@yajai/domain';

/** Sample data based on the persona in the proposal (§2) and the screens in the App Design. */

export const ME = 'nong-a';

export interface UrgentAck { lastMissedId: string; at: string; by: string }

export interface AppData {
  seedDate: string;
  /** minutes since today's midnight for the demo clock */
  clockMin: number;
  activePatientId: string;
  patients: Patient[];
  meds: Medication[];
  records: RoundRecord[];
  refill: Record<string, RefillState>;
  settings: Record<string, EscalationSettings>;
  devices: Record<string, DeviceStatus>;
  urgentAcks: Record<string, UrgentAck>;
}

export const DEMO_START_MIN = 12 * 60 + 22; // 12:22 · noon round 22 minutes late

export function makeSeed(today = startOfDay(new Date())): AppData {
  const key = (d: number) => dateKey(addDays(today, d));
  const iso = (d: number, round: RoundKey, plusMin: number) => addMinutes(roundStart(addDays(today, d), DEFAULT_SCHEDULE, round), plusMin).toISOString();

  const malee: Patient = {
    id: 'malee', name: 'คุณยายมาลี', initial: 'ม', age: 78, phone: '081-000-0078', deviceId: 'YJ-0412',
    schedule: { ...DEFAULT_SCHEDULE }, groupName: 'บ้านคุณยาย',
    healthNote: 'ความดันสูง · เบาหวาน',
    members: [
      { id: 'malee', name: 'คุณยายมาลี', initial: 'ม', role: 'patient', phone: '081-000-0078' },
      { id: ME, name: 'น้องเอ', initial: 'อ', role: 'caregiver', relation: 'หลาน' },
      { id: 'khun-b', name: 'คุณบี', initial: 'บ', role: 'caregiver', relation: 'ลูกสาว' },
      { id: 'somsri', name: 'ป้าสมศรี', initial: 'ศ', role: 'group', relation: 'ข้างบ้าน', phone: '089-000-0012' },
    ],
  };
  const somchai: Patient = {
    id: 'somchai', name: 'คุณตาสมชาย', initial: 'ส', age: 81, phone: '081-000-0081', deviceId: 'YJ-0388',
    schedule: { ...DEFAULT_SCHEDULE }, groupName: 'บ้านคุณตา',
    members: [
      { id: 'somchai', name: 'คุณตาสมชาย', initial: 'ส', role: 'patient', phone: '081-000-0081' },
      { id: ME, name: 'น้องเอ', initial: 'อ', role: 'caregiver', relation: 'หลาน' },
    ],
  };

  const meds: Medication[] = [
    { id: 'm1', patientId: 'malee', name: 'ยาลดความดัน', dose: '5 mg', perDose: 1, rounds: ['morning', 'noon'], food: 'after' },
    { id: 'm2', patientId: 'malee', name: 'ยาเบาหวาน', dose: '500 mg', perDose: 1, rounds: ['morning', 'noon', 'evening'], food: 'after' },
    { id: 'm3', patientId: 'malee', name: 'วิตามินบีรวม', perDose: 1, rounds: ['morning'], food: 'after' },
    { id: 'm4', patientId: 'malee', name: 'ยาช่วยนอนหลับ (ตามแพทย์สั่ง)', perDose: 1, rounds: ['bedtime'], food: 'none', note: 'ครึ่งเม็ดถ้านอนหลับได้เอง' },
    { id: 's1', patientId: 'somchai', name: 'ยาบำรุงหัวใจ', dose: '75 mg', perDose: 1, rounds: ['morning'], food: 'after' },
    { id: 's2', patientId: 'somchai', name: 'ยาลดกรด', dose: '20 mg', perDose: 1, rounds: ['noon'], food: 'before' },
    { id: 's3', patientId: 'somchai', name: 'ยาลดไขมัน', dose: '20 mg', perDose: 1, rounds: ['evening'], food: 'after' },
  ];

  const R = (patientId: string, d: number, round: RoundKey, rest: Partial<RoundRecord>): RoundRecord =>
    ({ patientId, date: key(d), round, ...rest });

  const records: RoundRecord[] = [];
  // คุณยายมาลี · last 6 days, mostly on time, a few cases from the design's history list
  for (let d = -6; d <= -1; d++) {
    for (const round of ['morning', 'noon', 'evening', 'bedtime'] as RoundKey[]) {
      if (d === -1 && (round === 'evening' || round === 'bedtime')) continue; // missed twice → urgent, acknowledged
      if (d === -2 && round === 'noon') { records.push(R('malee', d, round, { outcome: 'confirmed', at: iso(d, round, 34), by: ME, via: 'line_private' })); continue; }
      if (d === -2 && round === 'bedtime') { records.push(R('malee', d, round, { outcome: 'confirmed', at: iso(d, round, 41), by: 'somsri', via: 'line_group', claimedBy: 'somsri' })); continue; }
      if (d === -3 && round === 'noon') { records.push(R('malee', d, round, { outcome: 'skipped', at: iso(d, round, -20), by: 'khun-b', via: 'app', reason: 'hospital' })); continue; }
      if (d === -4 && round === 'evening') { records.push(R('malee', d, round, { outcome: 'late', at: iso(d, round, 46), by: 'malee', via: 'device' })); continue; }
      records.push(R('malee', d, round, { outcome: 'on_time', at: iso(d, round, 4 + ((d * 7 + round.length) % 20)), by: 'malee', via: 'device' }));
    }
  }
  records.push(R('malee', 0, 'morning', { outcome: 'on_time', at: iso(0, 'morning', 24), by: 'malee', via: 'device' }));
  // คุณตาสมชาย · all on time, today morning + noon done
  for (let d = -6; d <= 0; d++) {
    for (const round of ['morning', 'noon', 'evening'] as RoundKey[]) {
      if (d === 0 && round === 'evening') continue;
      records.push(R('somchai', d, round, { outcome: 'on_time', at: iso(d, round, 6 + ((d * 5 + round.length) % 15)), by: 'somchai', via: 'device' }));
    }
  }

  const deviceTime = at(today, '12:21').toISOString();
  return {
    seedDate: key(0),
    clockMin: DEMO_START_MIN,
    activePatientId: 'malee',
    patients: [malee, somchai],
    meds,
    records,
    // day 1 of the dish was 4 days ago → today's noon is slot 18
    refill: {
      malee: { startDate: key(-4), nextSlot: slotFor(4, 'noon') },
      somchai: { startDate: key(-2), nextSlot: slotFor(2, 'evening') },
    },
    settings: { malee: { ...DEFAULT_ESCALATION }, somchai: { ...DEFAULT_ESCALATION } },
    devices: {
      'YJ-0412': { online: true, lastSeen: deviceTime, slot: 0, trayHasPills: false, fw: '0.1.0' },
      'YJ-0388': { online: true, lastSeen: deviceTime, slot: 0, trayHasPills: false, fw: '0.1.0' },
    },
    urgentAcks: {
      malee: { lastMissedId: `${key(-1)}_bedtime`, at: at(addDays(today, -1), '23:12').toISOString(), by: ME },
    },
  };
}
