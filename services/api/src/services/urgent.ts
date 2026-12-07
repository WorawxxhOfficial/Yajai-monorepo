/** "ตรวจสอบแล้ว ปลอดภัย" on the urgent screen (FR-D3-2). */
import type { Db } from '../db/client';
import { appendAudit } from '../db/repositories/audit';
import type { PatientForUser } from '../db/repositories/patients';
import { ackUrgentAlert } from '../db/repositories/urgent';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { findUrgent } from './rounds';

/** Acknowledge the alert the caller saw; a stale id (alert changed or already acked) is URGENT_NOT_ACTIVE. */
export async function ackUrgent(deps: Deps, tx: Db, access: PatientForUser, userId: string, lastMissedRound: string): Promise<void> {
  const now = deps.clock.now();
  const urgent = await findUrgent(tx, access, now);
  if (!urgent || urgent.lastMissedRound !== lastMissedRound) throw new AppError('URGENT_NOT_ACTIVE');
  const acked = await ackUrgentAlert(tx, {
    patientId: access.patient.id, lastMissedRound, raisedAt: new Date(urgent.raisedAt), userId, at: now,
  });
  if (!acked) throw new AppError('URGENT_NOT_ACTIVE');
  await appendAudit(tx, {
    actorType: 'user', actorId: userId, action: 'urgent.ack', targetType: 'patient', targetId: access.patient.id,
    details: { lastMissedRound }, at: now,
  });
}
