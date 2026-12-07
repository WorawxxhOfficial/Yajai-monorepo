/**
 * The 7 × 4 tray and refill mode (FR-MED-2, FR-REF-1, FR-REF-2, BRD 4.8). The app steps through the plan;
 * the device turns to each slot and reports `refill_slot_ready`, and only then can the app go on.
 */
import { PILL_SLOTS, type RefillSession, type RefillStep, type SlotsResponse } from '@yajai/contract';
import {
  dateKey, deviceOnline, medsForRound, nextSlot, refillPlan, scheduleOn, slotInfo, slotPills, slotStates,
} from '@yajai/domain';
import type { Db } from '../db/client';
import { appendAudit } from '../db/repositories/audit';
import { activeMedications } from '../db/repositories/medications';
import { bumpDeviceConfig, deviceOfPatient, type DeviceRow } from '../db/repositories/devices';
import { lockPatient, scheduleVersions, type MedicationRow, type PatientForUser } from '../db/repositories/patients';
import {
  currentCycle, findOpenRefill, insertRefill, lockOpenRefill, updateRefill, type RefillRow,
} from '../db/repositories/refills';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import type { CommandQueue } from './deviceCommands';

/** Medications changed since the dish was filled: the device still holds the old set (BRD 4.8). */
function changedSinceRefill(cycle: RefillRow, meds: readonly MedicationRow[]): boolean {
  const now = slotPills(refillPlan(meds).filter((s) => s > 4 || cycle.plan.includes(s)), meds);
  return now.some((n, i) => n !== cycle.slotPills[i]);
}

/** GET /patients/:id/slots (FR-MED-2). */
export async function slots(deps: Deps, access: PatientForUser): Promise<SlotsResponse> {
  const db = deps.database.db;
  const pid = access.patient.id;
  const [cycle, meds, schedules] = await Promise.all([currentCycle(db, pid), activeMedications(db, pid), scheduleVersions(db, pid)]);
  const now = deps.clock.now();
  if (!cycle?.completedAt) {
    return {
      cycle: null, scheduleChangedSinceRefill: false,
      slots: Array.from({ length: PILL_SLOTS }, (_, i) => ({ slot: i + 1, date: null, round: slotInfo(i + 1, dateKey(now)).round, state: 'empty', pills: 0 })),
    };
  }
  const next = nextSlot(cycle.plan, cycle.startDate, scheduleOn(schedules, dateKey(now)), now);
  const states = slotStates(cycle.plan, next);
  return {
    cycle: { id: cycle.id, startDate: cycle.startDate, completedAt: cycle.completedAt.toISOString() },
    slots: states.map((state, i) => {
      const info = slotInfo(i + 1, cycle.startDate);
      return { slot: i + 1, date: info.date, round: info.round, state, pills: cycle.slotPills[i] ?? 0 };
    }),
    scheduleChangedSinceRefill: changedSinceRefill(cycle, meds),
  };
}

function sessionDto(r: RefillRow, meds: readonly MedicationRow[], device: DeviceRow | null, now: Date): RefillSession {
  const slot = r.plan[r.step] ?? r.plan[0] ?? 1;
  const { date, round } = slotInfo(slot, r.startDate);
  return {
    plan: r.plan, index: r.step, slot, date, round,
    meds: medsForRound(meds, round).map((m) => ({ name: m.name, perDose: m.perDose })),
    deviceReady: r.readySlot === slot,
    deviceOnline: device !== null && deviceOnline(device.lastSeenAt, now),
  };
}

/** GET /patients/:id/refill: the session in progress, or null. */
export async function refillState(deps: Deps, access: PatientForUser): Promise<{ session: RefillSession | null }> {
  const db = deps.database.db;
  const pid = access.patient.id;
  const [open, meds, device] = await Promise.all([findOpenRefill(db, pid), activeMedications(db, pid), deviceOfPatient(db, pid)]);
  return { session: open ? sessionDto(open, meds, device, deps.clock.now()) : null };
}

/** The patient's device, which must be online for refill mode (FR-REF-1). */
async function onlineDevice(tx: Db, patientId: string, now: Date): Promise<DeviceRow> {
  const device = await deviceOfPatient(tx, patientId);
  if (!device || !deviceOnline(device.lastSeenAt, now)) throw new AppError('DEVICE_OFFLINE');
  return device;
}

interface StepContext { deps: Deps; tx: Db; q: CommandQueue; access: PatientForUser; userId: string }

/** Start refill mode: plan from today's meds, slots of rounds that already started today stay empty. */
async function start(c: StepContext, now: Date): Promise<RefillRow> {
  const pid = c.access.patient.id;
  const existing = await lockOpenRefill(c.tx, pid);
  if (existing) return existing;
  const device = await onlineDevice(c.tx, pid, now);
  const meds = await activeMedications(c.tx, pid);
  const startDate = dateKey(now);
  const schedule = scheduleOn(await scheduleVersions(c.tx, pid), startDate);
  const plan = refillPlan(meds, { startDate, schedule, refilledAt: now });
  const first = plan[0];
  if (first === undefined) throw new AppError('VALIDATION_FAILED', { reason: 'no_meds' });
  const row = await insertRefill(c.tx, { patientId: pid, startDate, plan, slotPills: slotPills(plan, meds), createdBy: c.userId, at: now });
  await c.q.send(c.tx, device.id, 'refill_goto', { slot: first });
  return row;
}

/** Move one slot forward or back; forward only once the device stands at the current slot. */
async function move(c: StepContext, r: RefillRow, by: 1 | -1, now: Date): Promise<RefillRow> {
  const device = await onlineDevice(c.tx, c.access.patient.id, now);
  const step = r.step + by;
  if (step < 0 || step >= r.plan.length) throw new AppError('VALIDATION_FAILED', { step });
  if (by === 1 && r.readySlot !== r.plan[r.step]) throw new AppError('REFILL_DEVICE_NOT_READY');
  await updateRefill(c.tx, r.id, { step, readySlot: null });
  await c.q.send(c.tx, device.id, 'refill_goto', { slot: r.plan[step] });
  return { ...r, step, readySlot: null };
}

async function end(c: StepContext, r: RefillRow, finish: boolean, now: Date): Promise<null> {
  const pid = c.access.patient.id;
  if (finish) {
    if (r.step !== r.plan.length - 1 || r.readySlot !== r.plan[r.step]) throw new AppError('REFILL_DEVICE_NOT_READY');
    await updateRefill(c.tx, r.id, { completedAt: now });
    await bumpDeviceConfig(c.tx, pid);
  } else {
    await updateRefill(c.tx, r.id, { cancelledAt: now });
  }
  const device = await deviceOfPatient(c.tx, pid);
  if (device) {
    await c.q.send(c.tx, device.id, 'refill_end', {});
    // finished: the new cycle starts where the dish is; cancelled: the dish goes home (BRD 4.8)
    await c.q.send(c.tx, device.id, finish ? 'reload_config' : 'home', {});
  }
  return null;
}

/** POST /patients/:id/refill/{start,next,back,cancel,finish}. Returns the session after the step. */
export async function refillStep(c: StepContext, step: RefillStep): Promise<{ session: RefillSession | null }> {
  const now = c.deps.clock.now();
  const pid = c.access.patient.id;
  // one step at a time per patient: two caregivers pressing "start" together get the same session
  await lockPatient(c.tx, pid);
  let row: RefillRow | null;
  if (step === 'start') {
    row = await start(c, now);
  } else {
    const open = await lockOpenRefill(c.tx, pid);
    if (!open) throw new AppError('REFILL_NOT_ACTIVE');
    row = step === 'next' || step === 'back' ? await move(c, open, step === 'next' ? 1 : -1, now) : await end(c, open, step === 'finish', now);
  }
  await appendAudit(c.tx, {
    actorType: 'user', actorId: c.userId, action: `refill.${step}`, targetType: 'patient', targetId: pid, details: {}, at: now,
  });
  if (!row) return { session: null };
  const [meds, device] = await Promise.all([activeMedications(c.tx, pid), deviceOfPatient(c.tx, pid)]);
  return { session: sessionDto(row, meds, device, now) };
}

/** Event `refill_slot_ready`: the device stands at a slot; it counts only for the slot being filled. */
export async function onRefillSlotReady(tx: Db, device: DeviceRow, slot: number): Promise<void> {
  if (!device.patientId) return;
  const open = await lockOpenRefill(tx, device.patientId);
  if (open && open.plan[open.step] === slot) await updateRefill(tx, open.id, { readySlot: slot });
}
