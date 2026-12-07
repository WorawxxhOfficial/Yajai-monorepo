/** Medications (FR-MED, table `medications`). Edits and deletes archive the old row so history keeps it (BRD 8). */
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { MedicationBody } from '@yajai/contract';
import { required } from '@yajai/domain';
import type { Db } from '../client';
import { medications, patients } from '../schema';
import type { MedicationRow } from './patients';

/** A patient has a handful of meds; this cap bounds the list and the slot check (FR-MED-1). */
export const MEDICATIONS_PER_PATIENT_MAX = 40;

export async function activeMedications(db: Db, patientId: string): Promise<MedicationRow[]> {
  return db.select().from(medications)
    .where(and(eq(medications.patientId, patientId), isNull(medications.archivedAt)))
    .orderBy(asc(medications.createdAt)).limit(MEDICATIONS_PER_PATIENT_MAX);
}

export async function findActiveMedication(db: Db, id: string): Promise<MedicationRow | undefined> {
  const [row] = await db.select().from(medications).where(and(eq(medications.id, id), isNull(medications.archivedAt)));
  return row;
}

/** Serialise med edits of one patient, so two editors cannot overfill a slot together (FR-MED-3). */
export async function lockPatientMeds(tx: Db, patientId: string): Promise<void> {
  await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, patientId)).for('update');
}

export async function insertMedication(tx: Db, patientId: string, body: MedicationBody, at: Date): Promise<MedicationRow> {
  const [row] = await tx.insert(medications).values({
    patientId, name: body.name, dose: body.dose ?? null, perDose: body.perDose, rounds: body.rounds, food: body.food,
    note: body.note ?? null, createdAt: at, updatedAt: at,
  }).returning();
  return required(row, 'inserted medication');
}

export async function archiveMedication(tx: Db, id: string, at: Date): Promise<void> {
  await tx.update(medications).set({ archivedAt: at, updatedAt: sql`now()` }).where(eq(medications.id, id));
}
