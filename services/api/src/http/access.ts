/** Permission checks for patient-scoped endpoints (BRD 9.4). Every such route calls `requireAccess`. */
import type { Action } from '@yajai/contract';
import { canAny } from '@yajai/domain';
import { findPatientForUser, type PatientForUser } from '../db/repositories/patients';
import type { Db } from '../db/client';
import { AppError } from '../errors';

/**
 * The patient and the caller's membership, if the caller may do `action`.
 * Not a member → NOT_FOUND (do not reveal that the patient exists); member without the right → FORBIDDEN.
 */
export async function requireAccess(db: Db, userId: string, patientId: string, action: Action): Promise<PatientForUser> {
  const found = await findPatientForUser(db, patientId, userId);
  if (!found) throw new AppError('NOT_FOUND');
  if (!canAny(found.membership.roles, action)) throw new AppError('FORBIDDEN');
  return found;
}
