/** Creating and listing patients (FR-ONB-1, FR-ONB-2, FR-ONB-5). */
import { DEFAULT_SCHEDULE, type CreatePatientBodySchema, type Patient } from '@yajai/contract';
import { validateSchedule } from '@yajai/domain';
import type { z } from 'zod';
import { appendAudit } from '../db/repositories/audit';
import { deviceOfPatient, devicesOfPatients } from '../db/repositories/devices';
import { insertPatient, listPatientsForUser, type PatientForUser } from '../db/repositories/patients';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { ensurePatientRoom } from './members';
import { groupOfPatient, groupsOfPatients } from '../db/repositories/line';
import { deviceSummary, patientDto } from './views';

type CreatePatientInput = z.output<typeof CreatePatientBodySchema>;

/** First character of the display name without a Thai title, for the avatar. */
export function initialOf(displayName: string): string {
  const stripped = displayName.replace(/^(คุณยาย|คุณตา|คุณย่า|คุณปู่|คุณ|ยาย|ตา|ย่า|ปู่|ป้า|ลุง|น้า|อา)\s*/u, '');
  return Array.from(stripped || displayName)[0] ?? '?';
}

export async function createPatient(deps: Deps, userId: string, body: CreatePatientInput): Promise<Patient> {
  const schedule = body.schedule ?? DEFAULT_SCHEDULE;
  const problems = validateSchedule(schedule);
  if (problems.length > 0) throw new AppError('SCHEDULE_INVALID', { problems });
  const now = deps.clock.now();
  return deps.database.db.transaction(async (tx) => {
    await ensurePatientRoom(tx, userId);
    const row = await insertPatient(tx, {
      displayName: body.displayName,
      initial: body.initial ?? initialOf(body.displayName),
      age: body.age ?? null,
      phone: body.phone ?? null,
      healthNoteEnc: body.healthNote ? deps.cipher.encrypt(body.healthNote) : null,
      schedule,
      consentAt: now,
      createdBy: userId,
      self: body.self,
    });
    await appendAudit(tx, {
      actorType: 'user', actorId: userId, action: 'patient.create', targetType: 'patient', targetId: row.id,
      details: { self: body.self }, at: now,
    });
    return patientDto(row, { role: 'caregiver', roles: body.self ? ['caregiver', 'patient'] : ['caregiver'] }, deps.cipher, null);
  });
}

export async function listPatients(deps: Deps, userId: string): Promise<Patient[]> {
  const db = deps.database.db;
  const rows = await listPatientsForUser(db, userId);
  const now = deps.clock.now();
  const ids = rows.map((r) => r.patient.id);
  const [devices, groups] = await Promise.all([devicesOfPatients(db, ids), groupsOfPatients(db, ids)]);
  return rows.map((r) => {
    const d = devices.get(r.patient.id);
    return patientDto(r.patient, r.membership, deps.cipher, d ? deviceSummary(d, now) : null, groups.get(r.patient.id));
  });
}

/** One patient as the caller sees it, with its device. */
export async function patientView(deps: Deps, access: PatientForUser): Promise<Patient> {
  const [d, group] = await Promise.all([deviceOfPatient(deps.database.db, access.patient.id), groupOfPatient(deps.database.db, access.patient.id)]);
  return patientDto(access.patient, access.membership, deps.cipher, d ? deviceSummary(d, deps.clock.now()) : null, group);
}
