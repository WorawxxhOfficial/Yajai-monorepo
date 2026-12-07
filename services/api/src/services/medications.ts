/**
 * Medications (FR-MED-1, FR-MED-3, FR-MED-4). An edit archives the old row and inserts a new one, so
 * rounds that already started keep the meds they had (BRD 4.1, `medsAt`) and history stays true.
 */
import {
  ROUND_KEYS, type Medication, type MedicationBody, type RoundKey,
} from '@yajai/contract';
import { required, slotLoads, type MedForSlots } from '@yajai/domain';
import type { Db } from '../db/client';
import { appendAudit } from '../db/repositories/audit';
import {
  activeMedications, archiveMedication, insertMedication, lockPatientMeds, MEDICATIONS_PER_PATIENT_MAX,
} from '../db/repositories/medications';
import type { MedicationRow } from '../db/repositories/patients';
import type { Deps } from '../deps';
import { AppError } from '../errors';

export const medicationDto = (row: MedicationRow): Medication => ({
  id: row.id, patientId: row.patientId, name: row.name, dose: row.dose, perDose: row.perDose, rounds: row.rounds,
  food: row.food, note: row.note, updatedAt: row.updatedAt.toISOString(),
});

export interface MedicationSave { medication: Medication; crowdedRounds: RoundKey[] }

/** FR-MED-3: refuse more than 8 pills in a slot, warn above 6. */
function checkSlots(meds: readonly MedForSlots[]): RoundKey[] {
  const loads = slotLoads(meds);
  const over = ROUND_KEYS.filter((r) => loads[r] === 'overfilled');
  if (over.length > 0) throw new AppError('SLOT_OVERFILLED', { rounds: over });
  return ROUND_KEYS.filter((r) => loads[r] === 'crowded');
}

interface Change { patientId: string; userId: string; replaces: MedicationRow | null; body: MedicationBody | null }

/** Add, replace or archive one medication inside a transaction, with the slot check and the audit row. */
export async function changeMedication(deps: Deps, tx: Db, c: Change): Promise<MedicationSave | null> {
  const now = deps.clock.now();
  await lockPatientMeds(tx, c.patientId);
  const others = (await activeMedications(tx, c.patientId)).filter((m) => m.id !== c.replaces?.id);
  if (c.body && !c.replaces && others.length >= MEDICATIONS_PER_PATIENT_MAX) throw new AppError('VALIDATION_FAILED', { max: MEDICATIONS_PER_PATIENT_MAX });
  const crowdedRounds = c.body ? checkSlots([...others, { perDose: c.body.perDose, rounds: c.body.rounds }]) : [];
  if (c.replaces) await archiveMedication(tx, c.replaces.id, now);
  const saved = c.body ? await insertMedication(tx, c.patientId, c.body, now) : null;
  const target = required(saved ?? c.replaces, 'a medication to create, update or delete');
  await appendAudit(tx, {
    actorType: 'user', actorId: c.userId, action: !c.replaces ? 'medication.create' : saved ? 'medication.update' : 'medication.delete',
    // targeted at the patient so the activity feed finds it through the audit index (FR-HIS-3)
    targetType: 'patient', targetId: c.patientId, at: now,
    details: { medicationId: target.id, replaces: c.replaces?.id ?? null, name: target.name },
  });
  return saved ? { medication: medicationDto(saved), crowdedRounds } : null;
}
