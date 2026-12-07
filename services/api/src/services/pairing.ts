/** Pairing a device with a patient (FR-PAIR-1…4): claim code, then a button press on the device within 60 s. */
import { timingSafeEqual } from 'node:crypto';
import { PAIRING_SECONDS, type DeviceClaimBody, type ErrorCode, type Pairing } from '@yajai/contract';
import { afterClaimFailure, claimLocked, deviceOnline, pairingExpiry } from '@yajai/domain';
import { sha256 } from '../crypto';
import type { Db } from '../db/client';
import { appendAudit } from '../db/repositories/audit';
import {
  confirmPairing, deviceOfPatient, findPairing, insertPairing, lockDevice, saveClaimLock, setDevicePatient,
  type DeviceRow, type PairingRow,
} from '../db/repositories/devices';
import { lockOpenRefill, updateRefill } from '../db/repositories/refills';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { requireAccess } from '../http/access';
import type { CommandQueue } from './deviceCommands';

/** Compare two hex hashes without leaking where they differ. */
export const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const pairingDto = (p: PairingRow, now: Date): Pairing => ({
  id: p.id, deviceId: p.deviceId, expiresAt: p.expiresAt.toISOString(),
  status: p.confirmedAt ? 'confirmed' : now >= p.expiresAt ? 'expired' : 'waiting',
});

/** Result of a claim: refusals that must keep their written state (the failure count) are returned, not thrown. */
export type ClaimResult = { ok: true; pairing: Pairing } | { ok: false; code: ErrorCode };

/**
 * Check the claim code and ask the device to confirm (FR-PAIR-1, FR-PAIR-2). An unknown device answers like a
 * wrong code, so ids cannot be probed. A wrong code is counted; the 5th within an hour locks the device.
 */
export async function claimDevice(deps: Deps, tx: Db, q: CommandQueue, userId: string, body: DeviceClaimBody): Promise<ClaimResult> {
  const now = deps.clock.now();
  await requireAccess(tx, userId, body.patientId, 'pair_device');
  const device = await lockDevice(tx, body.deviceId);
  if (!device) return { ok: false, code: 'CLAIM_CODE_INVALID' };
  const lock = { failures: device.claimFailures, windowStart: device.claimWindowStart, lockedUntil: device.claimLockedUntil };
  if (claimLocked(lock, now)) return { ok: false, code: 'DEVICE_LOCKED' };
  if (!sameHash(sha256(body.claimCode), device.claimCodeHash)) {
    const next = afterClaimFailure(lock, now);
    await saveClaimLock(tx, device.id, next, now);
    return { ok: false, code: claimLocked(next, now) ? 'DEVICE_LOCKED' : 'CLAIM_CODE_INVALID' };
  }
  if (device.patientId && device.patientId !== body.patientId) return { ok: false, code: 'DEVICE_ALREADY_PAIRED' };
  const pairing = await insertPairing(tx, { deviceId: device.id, patientId: body.patientId, userId, expiresAt: pairingExpiry(now), at: now });
  await q.send(tx, device.id, 'pair_confirm', { pairingId: pairing.id, seconds: PAIRING_SECONDS });
  await appendAudit(tx, {
    actorType: 'user', actorId: userId, action: 'device.claim', targetType: 'patient', targetId: body.patientId, details: { deviceId: device.id }, at: now,
  });
  return { ok: true, pairing: pairingDto(pairing, now) };
}

/** GET /pairing/:id: the app polls this while the countdown runs (FR-PAIR-3). */
export async function pairingStatus(deps: Deps, userId: string, id: string): Promise<Pairing> {
  const db = deps.database.db;
  const p = await findPairing(db, id);
  if (!p) throw new AppError('NOT_FOUND');
  await requireAccess(db, userId, p.patientId, 'view');
  return pairingDto(p, deps.clock.now());
}

/**
 * The button was pressed (event `pair_confirmed`): bind the device to the patient. A patient keeps one
 * device, so a device they had before is released.
 */
export async function onPairConfirmed(tx: Db, device: DeviceRow, pairingId: string, now: Date): Promise<void> {
  const p = await findPairing(tx, pairingId);
  if (!p || p.deviceId !== device.id) throw new AppError('NOT_FOUND');
  if (p.confirmedAt) return;
  if (now >= p.expiresAt) throw new AppError('PAIRING_EXPIRED');
  const locked = await lockDevice(tx, device.id);
  if (locked?.patientId && locked.patientId !== p.patientId) throw new AppError('DEVICE_ALREADY_PAIRED');
  const previous = await deviceOfPatient(tx, p.patientId);
  if (previous && previous.id !== device.id) await setDevicePatient(tx, previous.id, null, now);
  await setDevicePatient(tx, device.id, p.patientId, now);
  await confirmPairing(tx, p.id, now);
  await appendAudit(tx, {
    actorType: 'user', actorId: p.userId, action: 'device.pair', targetType: 'patient', targetId: p.patientId, details: { deviceId: device.id }, at: now,
  });
}

/** "ยกเลิกการจับคู่" (FR-PAIR-4): free the device; a refill in progress ends with it. */
export async function unpairDevice(deps: Deps, tx: Db, q: CommandQueue, userId: string, patientId: string): Promise<void> {
  const now = deps.clock.now();
  await requireAccess(tx, userId, patientId, 'pair_device');
  const device = await deviceOfPatient(tx, patientId);
  if (!device) throw new AppError('NOT_FOUND');
  const open = await lockOpenRefill(tx, patientId);
  if (open) await updateRefill(tx, open.id, { cancelledAt: now });
  await setDevicePatient(tx, device.id, null, now);
  await q.send(tx, device.id, 'reload_config', {});
  await appendAudit(tx, {
    actorType: 'user', actorId: userId, action: 'device.unpair', targetType: 'patient', targetId: patientId, details: { deviceId: device.id }, at: now,
  });
}

/** "ทดสอบเสียง" and "กลับตำแหน่งเริ่มต้น" from settings; only while the device is online. */
export async function appDeviceCommand(deps: Deps, tx: Db, q: CommandQueue, userId: string, patientId: string, type: 'test' | 'home') {
  await requireAccess(tx, userId, patientId, 'pair_device');
  const device = await deviceOfPatient(tx, patientId);
  if (!device) throw new AppError('NOT_FOUND');
  if (!deviceOnline(device.lastSeenAt, deps.clock.now())) throw new AppError('DEVICE_OFFLINE');
  await q.send(tx, device.id, type === 'test' ? 'test_sound' : 'home', {});
}
