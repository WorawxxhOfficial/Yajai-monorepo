/**
 * The device side of the demo `ApiClient`: pairing, the tray and the refill wizard (FR-PAIR, FR-MED-2, FR-REF).
 * There is no real device, so it "presses the button" 3 s after a claim and "reaches" each slot after 0.8 s.
 * Only bundled in VITE_DEMO=1 builds.
 */
import {
  ERROR_INFO, PAIRING_SECONDS, type DeviceClaimBody, type ErrorCode, type Pairing, type RefillSession, type RefillStep, type SlotsResponse,
} from '@yajai/contract';
import { dayStart, medsForRound, nextSlot, refillPlan, slotInfo, slotPills, slotStates } from '@yajai/domain';
import { ApiError } from '../api/client';
import { demoData } from './data';
import { demoNow, medsOf, patientOf } from './model';
import { demoActions } from './store';

const BUTTON_AFTER_MS = 3000;
const SLOT_REACHED_AFTER_MS = 800;

const fail = (code: ErrorCode) => new ApiError(code, ERROR_INFO[code].message, ERROR_INFO[code].status);

interface DemoPairing { pairing: Pairing; patientId: string; pressAt: number }
interface DemoSession { plan: number[]; step: number; readyAt: number }

const pairings = new Map<string, DemoPairing>();
const sessions = new Map<string, DemoSession>();

export function claimDevice(body: DeviceClaimBody): Pairing {
  const now = Date.now();
  const pairing: Pairing = {
    id: crypto.randomUUID(), deviceId: body.deviceId, expiresAt: new Date(now + PAIRING_SECONDS * 1000).toISOString(), status: 'waiting',
  };
  pairings.set(pairing.id, { pairing, patientId: body.patientId, pressAt: now + BUTTON_AFTER_MS });
  return pairing;
}

export function pairingStatus(id: string): Pairing {
  const p = pairings.get(id);
  if (!p) throw fail('NOT_FOUND');
  if (p.pairing.status === 'waiting' && Date.now() >= p.pressAt) {
    p.pairing = { ...p.pairing, status: 'confirmed' };
    demoActions.setDevice(p.patientId, p.pairing.deviceId, demoNow(demoData.get()).toISOString());
  }
  return p.pairing;
}

export function unpair(pid: string): void {
  if (!patientOf(demoData.get(), pid).deviceId) throw fail('NOT_FOUND');
  sessions.delete(pid);
  demoActions.setDevice(pid, null, '');
}

export function slots(pid: string): SlotsResponse {
  const d = demoData.get();
  const p = patientOf(d, pid);
  const meds = medsOf(d, pid);
  const plan = refillPlan(meds);
  const { startDate } = d.refill[pid];
  const states = slotStates(plan, nextSlot(plan, startDate, p.schedule, demoNow(d)));
  const pills = slotPills(plan, meds);
  return {
    cycle: { id: crypto.randomUUID(), startDate, completedAt: dayStart(startDate).toISOString() },
    slots: states.map((state, i) => {
      const info = slotInfo(i + 1, startDate);
      return { slot: i + 1, date: info.date, round: info.round, state, pills: pills[i] ?? 0 };
    }),
    scheduleChangedSinceRefill: false,
  };
}

function sessionDto(pid: string, s: DemoSession): RefillSession {
  const d = demoData.get();
  const slot = s.plan[s.step] ?? 1;
  const { date, round } = slotInfo(slot, d.seedDate);
  return {
    plan: s.plan, index: s.step, slot, date, round, deviceReady: Date.now() >= s.readyAt, deviceOnline: true,
    meds: medsForRound(medsOf(d, pid), round).map((x) => ({ name: x.name, perDose: x.perDose })),
  };
}

export function refillState(pid: string): RefillSession | null {
  const s = sessions.get(pid);
  return s ? sessionDto(pid, s) : null;
}

function startSession(pid: string): DemoSession {
  const d = demoData.get();
  const p = patientOf(d, pid);
  if (!p.deviceId) throw fail('DEVICE_OFFLINE');
  const plan = refillPlan(medsOf(d, pid), { startDate: d.seedDate, schedule: p.schedule, refilledAt: demoNow(d) });
  if (plan.length === 0) throw new ApiError('VALIDATION_FAILED', ERROR_INFO.VALIDATION_FAILED.message, 400, { reason: 'no_meds' });
  return { plan, step: 0, readyAt: Date.now() + SLOT_REACHED_AFTER_MS };
}

/** The same rules as the server: forward only once the device stands at the slot. */
export function refillStep(pid: string, step: RefillStep): RefillSession | null {
  const open = sessions.get(pid);
  if (step === 'start') {
    const s = open ?? startSession(pid);
    sessions.set(pid, s);
    return sessionDto(pid, s);
  }
  if (!open) throw fail('REFILL_NOT_ACTIVE');
  const ready = Date.now() >= open.readyAt;
  if (step === 'cancel' || step === 'finish') {
    if (step === 'finish' && (!ready || open.step !== open.plan.length - 1)) throw fail('REFILL_DEVICE_NOT_READY');
    sessions.delete(pid);
    if (step === 'finish') demoActions.finishRefill(pid);
    return null;
  }
  const next = open.step + (step === 'next' ? 1 : -1);
  if (next < 0 || next >= open.plan.length) throw fail('VALIDATION_FAILED');
  if (step === 'next' && !ready) throw fail('REFILL_DEVICE_NOT_READY');
  const s = { ...open, step: next, readyAt: Date.now() + SLOT_REACHED_AFTER_MS };
  sessions.set(pid, s);
  return sessionDto(pid, s);
}
