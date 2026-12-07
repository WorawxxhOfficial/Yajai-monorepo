/**
 * Shapes of the local demo data. They predate the API contract and go away when the demo moves
 * behind the `ApiClient` interface (BRD phase 1, FR-DEMO-2).
 */
import type {
  ActionChannel, DateKey, FoodTiming, MemberRole, RoundKey, RoundOutcome, Schedule, SkipReason,
} from '@yajai/contract';

export interface Member {
  id: string;
  name: string;
  initial: string;
  role: MemberRole;
  relation?: string;
  phone?: string;
}

export interface Patient {
  id: string;
  name: string;
  initial: string;
  age?: number;
  phone?: string;
  /** null until a device is paired */
  deviceId: string | null;
  schedule: Schedule;
  healthNote?: string;
  members: Member[];
  groupName?: string;
}

export interface Medication {
  id: string;
  patientId: string;
  name: string;
  dose?: string;
  perDose: number;
  rounds: RoundKey[];
  food: FoodTiming;
  note?: string;
}

export interface RefillState {
  /** day 1 of the dish */
  startDate: DateKey;
  /** next slot that will be dispensed (1–28), or 29 when the dish is empty */
  nextSlot: number;
}

export interface DemoSnooze {
  role: 'patient' | 'caregiver';
  minutes: number;
  /** ISO instant */
  at: string;
}

export interface RoundRecord {
  patientId: string;
  date: DateKey;
  round: RoundKey;
  outcome?: RoundOutcome;
  /** ISO instant of the outcome */
  at?: string;
  by?: string;
  via?: ActionChannel;
  reason?: SkipReason;
  snoozes?: DemoSnooze[];
  claimedBy?: string;
}

export interface DeviceStatus {
  online: boolean;
  lastSeen: string;
  slot: number;
  trayHasPills: boolean;
  fw: string;
}
