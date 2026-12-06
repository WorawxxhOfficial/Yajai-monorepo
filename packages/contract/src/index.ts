/**
 * @yajai/contract — the shapes every part of YaJai agrees on.
 * Used by the web app now, the mobile app later, the server and (as documentation) the ESP32 firmware.
 * Source: YaJai_Project_Proposal_v1.0 sections 5 and 9.
 */

// ------------------------------------------------------------------ rounds

export type RoundKey = 'morning' | 'noon' | 'evening' | 'bedtime';

export const ROUND_KEYS: readonly RoundKey[] = ['morning', 'noon', 'evening', 'bedtime'];

export const ROUND_LABEL: Record<RoundKey, string> = {
  morning: 'เช้า',
  noon: 'กลางวัน',
  evening: 'เย็น',
  bedtime: 'ก่อนนอน',
};

/** "HH:MM" in Asia/Bangkok local time. */
export type ClockTime = string;

export type Schedule = Record<RoundKey, ClockTime>;

export const DEFAULT_SCHEDULE: Schedule = { morning: '08:00', noon: '12:00', evening: '18:00', bedtime: '21:00' };

/**
 * Final state of a round as shown in history (the five statuses from the design),
 * plus the live states a round can be in before it closes.
 */
export type RoundOutcome = 'on_time' | 'late' | 'confirmed' | 'skipped' | 'missed';
export type RoundLiveState = 'upcoming' | 'alerting';
export type RoundState = RoundOutcome | RoundLiveState;

export const OUTCOME_LABEL: Record<RoundOutcome, string> = {
  on_time: 'ตรงเวลา',
  late: 'กินช้า',
  confirmed: 'ผู้ดูแลยืนยัน',
  skipped: 'ข้าม',
  missed: 'พลาด',
};

export type SkipReason = 'doctor' | 'hospital' | 'away';
export const SKIP_REASON_LABEL: Record<SkipReason, string> = {
  doctor: 'หมอสั่งงด',
  hospital: 'อยู่โรงพยาบาล',
  away: 'ไม่อยู่บ้าน',
};

/** How an outcome was recorded. */
export type ActionChannel = 'device' | 'app' | 'line_private' | 'line_group' | 'system';

/** One round on one day for one patient. Stored once the round has an outcome or a snooze. */
export interface RoundRecord {
  patientId: string;
  /** local date "YYYY-MM-DD" */
  date: string;
  round: RoundKey;
  outcome?: RoundOutcome;
  /** ISO timestamp of the outcome */
  at?: string;
  /** member id who acted */
  by?: string;
  via?: ActionChannel;
  reason?: SkipReason;
  /** ISO timestamp; reminders pause until then (one snooze per round) */
  snoozedUntil?: string;
  /** member id of the group member who pressed "รับเรื่อง" */
  claimedBy?: string;
}

// ------------------------------------------------------------------ people

export type MemberRole = 'patient' | 'caregiver' | 'group';

export interface Member {
  id: string;
  name: string;
  /** short label shown in avatars */
  initial: string;
  role: MemberRole;
  relation?: string;
  phone?: string;
}

export const ROLE_LABEL: Record<MemberRole, string> = {
  patient: 'ผู้ใช้ยา',
  caregiver: 'ผู้ดูแลหลัก',
  group: 'กลุ่มดูแล',
};

export const ROLE_RIGHTS: Record<MemberRole, string> = {
  patient: 'รับยา · ยืนยัน · เลื่อนเตือน',
  caregiver: 'ทุกอย่าง รวมถึงข้ามรอบและแก้ตารางยา',
  group: 'รับเรื่อง · ยืนยันได้เมื่อรับเรื่องแล้ว',
};

export interface Patient {
  id: string;
  name: string;
  initial: string;
  age?: number;
  phone?: string;
  deviceId: string;
  schedule: Schedule;
  /** visible to main caregivers only (consent asked at onboarding) */
  healthNote?: string;
  members: Member[];
  /** LINE group name used for Community Care */
  groupName?: string;
}

// ------------------------------------------------------------------ meds

export type FoodTiming = 'before' | 'after' | 'none';
export const FOOD_LABEL: Record<FoodTiming, string> = { before: 'ก่อนอาหาร', after: 'หลังอาหาร', none: 'ไม่ระบุ' };

export interface Medication {
  id: string;
  patientId: string;
  name: string;
  /** free text, e.g. "5 mg" */
  dose?: string;
  /** pills per round */
  perDose: number;
  rounds: RoundKey[];
  food: FoodTiming;
  note?: string;
}

/** The dish has 28 pill slots + 1 home slot. Slot 1 = day 1 morning, slot 28 = day 7 bedtime. */
export const PILL_SLOTS = 28;
export const DISH_SLOTS = 29;

export interface RefillState {
  /** "YYYY-MM-DD" of day 1 in the dish */
  startDate: string;
  /** next slot that will be dispensed (1–28), or 29 when the dish is empty */
  nextSlot: number;
}

// ------------------------------------------------------------------ escalation

export interface EscalationSettings {
  /** minutes after round time */
  repeatPatient: number;
  caregiver: number;
  group: number;
  finalCaregiver: number;
  /** auto-close after this many minutes (or 30 min before the next round, whichever is first) */
  close: number;
  /** no group alerts in this window */
  nightStart: ClockTime;
  nightEnd: ClockTime;
  /** group messages never show drug names or conditions */
  hideDrugNames: boolean;
}

export const DEFAULT_ESCALATION: EscalationSettings = {
  repeatPatient: 10,
  caregiver: 20,
  group: 30,
  finalCaregiver: 60,
  close: 120,
  nightStart: '22:00',
  nightEnd: '06:00',
  hideDrugNames: true,
};

/** Per-round caps on notifications. */
export const ALERT_CAPS = { patient: 2, caregiver: 3, group: 1 } as const;

// ------------------------------------------------------------------ device ↔ Firebase (Realtime Database)

export interface DeviceStatus {
  online: boolean;
  /** ISO timestamp, written every 60 s */
  lastSeen: string;
  slot: number;
  trayHasPills: boolean;
  /** 0–100, MVP only */
  battery?: number;
  fw: string;
}

export type DeviceCommandType = 'dispense' | 'skip_to_bin' | 'refill_next' | 'home' | 'test';
export interface DeviceCommand {
  type: DeviceCommandType;
  /** "YYYY-MM-DD_round" */
  roundId?: string;
  by: 'app' | 'server';
  at: string;
  ack?: boolean;
}

export type DeviceEventType = 'button_press' | 'dispensed' | 'tray_taken' | 'tray_left' | 'to_bin' | 'error';
export interface DeviceEvent {
  type: DeviceEventType;
  roundId?: string;
  slot?: number;
  at: string;
}

/** Realtime Database paths for one device. */
export const devicePaths = (deviceId: string) => ({
  root: `devices/${deviceId}`,
  config: `devices/${deviceId}/config`,
  status: `devices/${deviceId}/status`,
  commands: `devices/${deviceId}/commands`,
  events: `devices/${deviceId}/events`,
});

export const roundId = (date: string, round: RoundKey) => `${date}_${round}`;
