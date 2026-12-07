/** `pnpm export-patient <id>` (FR-OPS-2): all of a patient's data as JSON, health note decrypted for its owner. */
import type { FieldCipher } from '../crypto';
import type { Db } from '../db/client';
import { patientExportRows } from '../db/repositories/export';

export async function exportPatient(db: Db, cipher: FieldCipher, patientId: string, now: Date) {
  const rows = await patientExportRows(db, patientId);
  if (!rows) return null;
  const { patient: row, ...related } = rows;
  const { healthNoteEnc, ...patient } = row;
  return {
    exportedAt: now.toISOString(),
    patient: { ...patient, healthNote: healthNoteEnc ? cipher.decrypt(healthNoteEnc) : null },
    ...related,
  };
}
