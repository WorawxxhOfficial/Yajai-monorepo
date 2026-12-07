/** Devices, pairing requests, commands and events (BRD 5.8, 8, 10). */
import { and, asc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { DeviceCommandType, DeviceStatusBody } from '@yajai/contract';
import { required, type ClaimLock } from '@yajai/domain';
import type { Db } from '../client';
import { deviceCommands, deviceEvents, devices, pairingRequests } from '../schema';

export type DeviceRow = typeof devices.$inferSelect;
export type PairingRow = typeof pairingRequests.$inferSelect;
export type CommandRow = typeof deviceCommands.$inferSelect;

/** Commands handed out per long-poll answer; the rest follow on the next poll. */
export const COMMANDS_PER_POLL = 20;

export async function insertDevice(db: Db, d: { id: string; claimCodeHash: string; secretHash: string; at: Date }): Promise<void> {
  await db.insert(devices).values({ id: d.id, claimCodeHash: d.claimCodeHash, secretHash: d.secretHash, createdAt: d.at, updatedAt: d.at });
}

export async function findDevice(db: Db, id: string): Promise<DeviceRow | null> {
  const [row] = await db.select().from(devices).where(eq(devices.id, id)).limit(1);
  return row ?? null;
}

/** The device row, locked until the caller's transaction ends. */
export async function lockDevice(tx: Db, id: string): Promise<DeviceRow | null> {
  const [row] = await tx.select().from(devices).where(eq(devices.id, id)).limit(1).for('update');
  return row ?? null;
}

/** Devices of several patients in one query (overview cards). */
export async function devicesOfPatients(db: Db, patientIds: readonly string[]): Promise<Map<string, DeviceRow>> {
  if (patientIds.length === 0) return new Map();
  const rows = await db.select().from(devices).where(inArray(devices.patientId, [...patientIds]));
  return new Map(rows.flatMap((r) => (r.patientId ? [[r.patientId, r] as const] : [])));
}

export async function deviceOfPatient(db: Db, patientId: string): Promise<DeviceRow | null> {
  return (await devicesOfPatients(db, [patientId])).get(patientId) ?? null;
}

export async function saveDeviceStatus(db: Db, id: string, s: DeviceStatusBody, at: Date): Promise<void> {
  await db.update(devices).set({ fw: s.fw, slot: s.slot, trayHasPills: s.trayHasPills, rssi: s.rssi, lastSeenAt: at, updatedAt: at })
    .where(eq(devices.id, id));
}

/** Any authenticated request shows the device is alive. */
export async function touchDevice(db: Db, id: string, at: Date): Promise<void> {
  await db.update(devices).set({ lastSeenAt: at }).where(eq(devices.id, id));
}

export async function saveClaimLock(tx: Db, id: string, lock: ClaimLock, at: Date): Promise<void> {
  await tx.update(devices).set({
    claimFailures: lock.failures, claimWindowStart: lock.windowStart, claimLockedUntil: lock.lockedUntil, updatedAt: at,
  }).where(eq(devices.id, id));
}

/** Pair (`patientId`) or unpair (null). The device gets a new config either way. */
export async function setDevicePatient(tx: Db, id: string, patientId: string | null, at: Date): Promise<void> {
  await tx.update(devices).set({
    patientId, configVersion: sql`${devices.configVersion} + 1`, claimFailures: 0, claimWindowStart: null, claimLockedUntil: null, updatedAt: at,
  }).where(eq(devices.id, id));
}

/** The patient's schedule, settings or refill cycle changed: their device must fetch its config again. */
export async function bumpDeviceConfig(tx: Db, patientId: string): Promise<void> {
  await tx.update(devices).set({ configVersion: sql`${devices.configVersion} + 1` }).where(eq(devices.patientId, patientId));
}

export async function insertPairing(tx: Db, p: { deviceId: string; patientId: string; userId: string; expiresAt: Date; at: Date }): Promise<PairingRow> {
  const [row] = await tx.insert(pairingRequests).values({ ...p, createdAt: p.at }).returning();
  return required(row, 'inserted pairing request');
}

export async function findPairing(db: Db, id: string): Promise<PairingRow | null> {
  const [row] = await db.select().from(pairingRequests).where(eq(pairingRequests.id, id)).limit(1);
  return row ?? null;
}

export async function confirmPairing(tx: Db, id: string, at: Date): Promise<void> {
  await tx.update(pairingRequests).set({ confirmedAt: at }).where(eq(pairingRequests.id, id));
}

export async function insertCommand(
  tx: Db, c: { deviceId: string; type: DeviceCommandType; payload: Record<string, unknown>; expiresAt: Date; at: Date },
): Promise<CommandRow> {
  const [row] = await tx.insert(deviceCommands).values({ ...c, createdAt: c.at }).returning();
  return required(row, 'inserted device command');
}

/**
 * Commands to hand out now: not acked, not expired, and either never delivered or delivered before
 * `redeliverBefore` (the device restarted before acking). Oldest first, bounded.
 */
export async function pendingCommands(db: Db, deviceId: string, now: Date, redeliverBefore: Date): Promise<CommandRow[]> {
  return db.select().from(deviceCommands).where(and(
    eq(deviceCommands.deviceId, deviceId), isNull(deviceCommands.ackedAt), sql`${deviceCommands.expiresAt} > ${now}`,
    or(isNull(deviceCommands.deliveredAt), lt(deviceCommands.deliveredAt, redeliverBefore)),
  )).orderBy(asc(deviceCommands.seq)).limit(COMMANDS_PER_POLL);
}

export async function markDelivered(db: Db, ids: readonly string[], at: Date): Promise<void> {
  if (ids.length === 0) return;
  await db.update(deviceCommands).set({ deliveredAt: at }).where(inArray(deviceCommands.id, [...ids]));
}

export async function findCommand(db: Db, id: string): Promise<CommandRow | null> {
  const [row] = await db.select().from(deviceCommands).where(eq(deviceCommands.id, id)).limit(1);
  return row ?? null;
}

/** Record the device's answer; null when the command is unknown, another device's, or already acked. */
export async function ackCommand(
  tx: Db, a: { id: string; deviceId: string; result: 'ok' | 'error'; error: string | null; at: Date },
): Promise<CommandRow | null> {
  const [row] = await tx.update(deviceCommands).set({ ackedAt: a.at, result: a.result, error: a.error })
    .where(and(eq(deviceCommands.id, a.id), eq(deviceCommands.deviceId, a.deviceId), isNull(deviceCommands.ackedAt)))
    .returning();
  return row ?? null;
}

/** Store one event; false when (device, boot, seq) was seen before. */
export async function insertEvent(
  tx: Db, e: { deviceId: string; bootId: string; seq: number; type: string; payload: unknown; occurredAt: Date; receivedAt: Date },
): Promise<boolean> {
  const rows = await tx.insert(deviceEvents).values(e).onConflictDoNothing().returning({ id: deviceEvents.id });
  return rows.length === 1;
}

/** Every device, for the operator's `pnpm list-devices`. A school project has tens, not thousands. */
export const DEVICES_LIST_MAX = 1000;

export async function listDevices(db: Db): Promise<DeviceRow[]> {
  return db.select().from(devices).orderBy(asc(devices.id)).limit(DEVICES_LIST_MAX);
}
