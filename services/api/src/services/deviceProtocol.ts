/**
 * The server side of `/device/v1` (BRD 10): config, status, events and commands. The device is the truth
 * about where its dish is and what it dispensed; the server is the truth about round outcomes.
 */
import {
  DEFAULT_ESCALATION, DEFAULT_SCHEDULE, DeviceCommandSchema, LONG_POLL_MAX_SECONDS, PILL_SLOTS, type DeviceCommand, type DeviceCommandAckBody,
  type DeviceConfig, type DeviceEvent, type DeviceStatusBody, type RoundKey,
} from '@yajai/contract';
import { dateKey, minutesBetween, roundCloseAt, roundStart, scheduleOn } from '@yajai/domain';
import type { Db } from '../db/client';
import { appendAudit } from '../db/repositories/audit';
import {
  ackCommand, findCommand, insertEvent, markDelivered, pendingCommands, saveDeviceStatus, type CommandRow, type DeviceRow,
} from '../db/repositories/devices';
import { findPatient, getEscalationSettings, scheduleVersions } from '../db/repositories/patients';
import { currentCycle } from '../db/repositories/refills';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { noteToCaregivers } from '../worker/deviceNotes';
import { onPairConfirmed } from './pairing';
import { onRefillSlotReady } from './refill';
import { takeByDevice } from './roundActions';

/** A command handed out but not acked within this time is handed out again (the device restarted). */
const REDELIVER_AFTER_MS = 60_000;

/** The config the device runs on, also offline (BRD 10). An unpaired device gets an empty dish. */
export async function deviceConfig(deps: Deps, device: DeviceRow): Promise<DeviceConfig> {
  const db = deps.database.db;
  const now = deps.clock.now();
  const pid = device.patientId;
  const [settings, schedules, cycle] = pid
    ? await Promise.all([getEscalationSettings(db, pid), scheduleVersions(db, pid), currentCycle(db, pid)])
    : [DEFAULT_ESCALATION, [], null];
  const today = dateKey(now);
  const schedule = schedules.length > 0 ? scheduleOn(schedules, today) : DEFAULT_SCHEDULE;
  const closeAfter = (r: RoundKey) =>
    minutesBetween(roundStart(today, schedule, r), roundCloseAt(today, schedule, r, settings));
  const closeAfterMinutes: Record<RoundKey, number> = {
    morning: closeAfter('morning'), noon: closeAfter('noon'),
    evening: closeAfter('evening'), bedtime: closeAfter('bedtime'),
  };
  return {
    configVersion: device.configVersion,
    serverTime: now.getTime(),
    schedule,
    cycleStartDate: cycle?.startDate ?? null,
    slots: cycle ? cycle.slotPills : Array.from({ length: PILL_SLOTS }, () => 0),
    night: { start: settings.nightStart, end: settings.nightEnd },
    repeatAfterMinutes: settings.repeatPatient,
    silenceAfterMinutes: settings.finalCaregiver,
    closeAfterMinutes,
  };
}

export async function recordStatus(deps: Deps, device: DeviceRow, body: DeviceStatusBody) {
  const now = deps.clock.now();
  await saveDeviceStatus(deps.database.db, device.id, body, now);
  return { refetchConfig: body.configVersion !== device.configVersion, serverTime: now.getTime() };
}

/** Apply one new event. Business refusals are recorded, never thrown: the device must not resend forever. */
async function applyEvent(deps: Deps, tx: Db, device: DeviceRow, e: DeviceEvent, now: Date): Promise<void> {
  switch (e.type) {
    case 'pair_confirmed': return onPairConfirmed(tx, device, e.payload.pairingId, now);
    case 'refill_slot_ready': return onRefillSlotReady(tx, device, e.payload.slot);
    case 'dispensed': {
      const patient = device.patientId ? await findPatient(tx, device.patientId) : null;
      if (!patient) return;
      const takenAt = new Date(Math.min(Date.parse(e.at), now.getTime()));
      // the device acts for the patient it is paired with
      const access = { patient, membership: { role: 'patient' as const, roles: ['patient' as const] } };
      const { decision, missedBefore } = await takeByDevice(deps, tx, { access, actor: { type: 'device', id: device.id }, date: e.payload.date, round: e.payload.round }, takenAt);
      // pills left the device after the round closed: the outcome stays, a caregiver should check (BRD Q19)
      if (!decision.ok && missedBefore) {
        await noteToCaregivers(deps, tx, patient, e.payload.date, e.payload.round, 'late_dispense', now);
      }
      return;
    }
    case 'tray_timeout': {
      const patient = device.patientId ? await findPatient(tx, device.patientId) : null;
      if (patient) await noteToCaregivers(deps, tx, patient, e.payload.date, e.payload.round, 'tray', now);
      return;
    }
    case 'error':
      await appendAudit(tx, {
        actorType: 'device', actorId: device.id, action: 'device.error', targetType: 'device', targetId: device.id,
        details: { code: e.payload.code, message: e.payload.message }, at: now,
      });
      return;
    // stored for history only
    case 'round_alert': case 'tray_picked': case 'snoozed': case 'skipped_to_bin': case 'homed':
      return;
  }
}

/** Store a batch; an event already seen (same bootId + seq) is counted but not applied again. */
export async function recordEvents(deps: Deps, device: DeviceRow, events: readonly DeviceEvent[]) {
  const now = deps.clock.now();
  let accepted = 0;
  let duplicates = 0;
  for (const e of events) {
    await deps.database.db.transaction(async (tx) => {
      const fresh = await insertEvent(tx, {
        deviceId: device.id, bootId: e.bootId, seq: e.seq, type: e.type, payload: e.payload, occurredAt: new Date(e.at), receivedAt: now,
      });
      if (!fresh) { duplicates++; return; }
      accepted++;
      try {
        // a savepoint, so a refused event leaves no half-written changes behind
        await tx.transaction((sp) => applyEvent(deps, sp, device, e, now));
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        await appendAudit(tx, {
          actorType: 'device', actorId: device.id, action: 'device.event_refused', targetType: 'device', targetId: device.id,
          details: { type: e.type, code: err.code }, at: now,
        });
      }
    });
  }
  return { accepted, duplicates };
}

/** Stored commands are parsed with the protocol schema, so a bad row fails here and not on the device. */
const toCommand = (c: CommandRow): DeviceCommand =>
  DeviceCommandSchema.parse({ id: c.id, type: c.type, payload: c.payload, expiresAt: c.expiresAt.toISOString() });

/** Pending commands now, marked delivered. */
async function takeCommands(deps: Deps, deviceId: string): Promise<DeviceCommand[]> {
  const db = deps.database.db;
  const now = deps.clock.now();
  const rows = await pendingCommands(db, deviceId, now, new Date(now.getTime() - REDELIVER_AFTER_MS));
  await markDelivered(db, rows.map((r) => r.id), now);
  return rows.map(toCommand);
}

/**
 * Long-poll (BRD 10): answer at once when commands wait, else wait up to `waitSeconds` for one. The wait
 * wakes on a new command for this device and re-checks the database at least every 2 seconds, so a
 * command written by another process is not missed.
 */
export async function pollCommands(deps: Deps, deviceId: string, waitSeconds: number, signal: AbortSignal): Promise<DeviceCommand[]> {
  const deadline = Date.now() + Math.min(waitSeconds, LONG_POLL_MAX_SECONDS) * 1000;
  for (;;) {
    const found = await takeCommands(deps, deviceId);
    const left = deadline - Date.now();
    if (found.length > 0 || left <= 0 || signal.aborted) return found;
    await deps.deviceWake.wait(deviceId, Math.min(left, 2000), signal);
  }
}

export async function acknowledge(deps: Deps, device: DeviceRow, id: string, body: DeviceCommandAckBody): Promise<void> {
  const now = deps.clock.now();
  await deps.database.db.transaction(async (tx) => {
    const row = await ackCommand(tx, { id, deviceId: device.id, result: body.result, error: body.result === 'error' ? body.reason : null, at: now });
    if (!row) {
      // an ack sent again after a lost answer is fine; another device's or an unknown command is not
      const known = await findCommand(tx, id);
      if (known?.deviceId === device.id && known.ackedAt) return;
      throw new AppError('NOT_FOUND');
    }
    if (row.result === 'error') {
      await appendAudit(tx, {
        actorType: 'device', actorId: device.id, action: 'device.command_failed', targetType: 'device', targetId: device.id,
        details: { type: row.type, reason: row.error }, at: now,
      });
    }
  });
}
