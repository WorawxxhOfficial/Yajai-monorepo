/** Patients, their members and escalation settings (BRD 8, FR-ONB-5). */
import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  DEFAULT_ESCALATION, PATIENTS_PER_USER_MAX, type AppRole, type EscalationSettings, type MemberRole, type Schedule,
} from '@yajai/contract';
import { required, type ScheduleVersion } from '@yajai/domain';
import { z } from 'zod';
import type { Db } from '../client';
import { escalationSettings, medications, patientMembers, patients, patientSchedules } from '../schema';

export type PatientRow = typeof patients.$inferSelect;
export type MedicationRow = typeof medications.$inferSelect;

const hhmm = (t: string) => t.slice(0, 5);

export const scheduleOf = (p: PatientRow): Schedule => ({
  morning: hhmm(p.scheduleMorning), noon: hhmm(p.scheduleNoon), evening: hhmm(p.scheduleEvening), bedtime: hhmm(p.scheduleBedtime),
});

export interface NewPatient {
  displayName: string;
  initial: string;
  age: number | null;
  phone: string | null;
  healthNoteEnc: string | null;
  schedule: Schedule;
  consentAt: Date;
  createdBy: string;
  /** creator is the patient too ("ฉันกินยาเอง") */
  self: boolean;
}

/** Create the patient, make the creator a caregiver, and store the first schedule and default escalation settings. */
export async function insertPatient(db: Db, p: NewPatient): Promise<PatientRow> {
  const [inserted] = await db.insert(patients).values({
    displayName: p.displayName, initial: p.initial, age: p.age, phone: p.phone, healthNoteEnc: p.healthNoteEnc,
    scheduleMorning: p.schedule.morning, scheduleNoon: p.schedule.noon,
    scheduleEvening: p.schedule.evening, scheduleBedtime: p.schedule.bedtime,
    consentAt: p.consentAt, createdBy: p.createdBy, createdAt: p.consentAt, updatedAt: p.consentAt,
  }).returning();
  const row = required(inserted, 'inserted patient');
  await db.insert(patientMembers).values({ patientId: row.id, userId: p.createdBy, role: 'caregiver', isSelf: p.self, createdAt: p.consentAt });
  await db.insert(patientSchedules).values({ patientId: row.id, effectiveAt: p.consentAt, createdBy: p.createdBy, createdAt: p.consentAt, ...p.schedule });
  const e = DEFAULT_ESCALATION;
  await db.insert(escalationSettings).values({
    patientId: row.id, repeatPatient: e.repeatPatient, caregiver: e.caregiver, groupDelay: e.group,
    finalCaregiver: e.finalCaregiver, closeAfter: e.close, nightStart: e.nightStart, nightEnd: e.nightEnd,
    hideDrugNames: e.hideDrugNames, notifyGroupOnTaken: e.notifyGroupOnTaken, lowStockRounds: e.lowStockRounds,
  });
  return row;
}

export type PatientUpdate = Partial<Pick<PatientRow, 'displayName' | 'initial' | 'age' | 'phone' | 'healthNoteEnc'>>;

export async function updatePatient(tx: Db, patientId: string, u: PatientUpdate, at: Date): Promise<PatientRow> {
  const [row] = await tx.update(patients).set({ ...u, updatedAt: at }).where(eq(patients.id, patientId)).returning();
  return required(row, 'updated patient');
}

/** Remove a patient; members, meds, rounds, settings, notifications and codes go with it (FK cascade). */
export async function deletePatientRow(tx: Db, patientId: string): Promise<void> {
  await tx.delete(patients).where(eq(patients.id, patientId));
}

/** Serialise changes to one patient's meds or members (FR-MED-3, FR-SET-1): row lock inside the caller's transaction. */
export async function lockPatient(tx: Db, patientId: string): Promise<void> {
  await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, patientId)).for('update');
}

/** Patients in id order, a page at a time: the worker walks all of them each tick. */
export async function patientPage(db: Db, afterId: string | null, limit: number): Promise<PatientRow[]> {
  return db.select().from(patients).where(afterId ? gt(patients.id, afterId) : undefined).orderBy(asc(patients.id)).limit(limit);
}

/** node-postgres and PGlite both answer `{ rows }`; the driver type says unknown, so it is checked. */
const LockResultSchema = z.object({ rows: z.array(z.object({ locked: z.boolean() })) });

/**
 * Take the worker's lock on one patient for the rest of the transaction, or return false when another worker
 * holds it. Separate from the row lock, so the worker never waits on a person using the app.
 */
export async function tryLockPatientWork(tx: Db, patientId: string): Promise<boolean> {
  const result = await tx.execute(sql`select pg_try_advisory_xact_lock(hashtext(${`worker:${patientId}`})) as locked`);
  return LockResultSchema.parse(result).rows[0]?.locked === true;
}

export interface Membership {
  role: AppRole;
  /** every role this member holds; a self-caring caregiver is also `patient` */
  roles: MemberRole[];
}

const rolesOf = (m: { role: AppRole; isSelf: boolean }): MemberRole[] =>
  (m.isSelf && m.role === 'caregiver' ? ['caregiver', 'patient'] : [m.role]);

export interface PatientForUser {
  patient: PatientRow;
  membership: Membership;
}

export async function findPatient(db: Db, id: string): Promise<PatientRow | null> {
  const [row] = await db.select().from(patients).where(eq(patients.id, id)).limit(1);
  return row ?? null;
}

/** Patients the user is a member of, oldest first. */
export async function listPatientsForUser(db: Db, userId: string): Promise<PatientForUser[]> {
  const rows = await db.select({ p: patients, m: patientMembers }).from(patientMembers)
    .innerJoin(patients, eq(patients.id, patientMembers.patientId))
    .where(eq(patientMembers.userId, userId))
    .orderBy(asc(patients.createdAt), asc(patients.id))
    .limit(PATIENTS_PER_USER_MAX);
  return rows.map((r) => ({ patient: r.p, membership: { role: r.m.role, roles: rolesOf(r.m) } }));
}

/** One patient, only if the user is a member; null otherwise (callers answer 404, never 403). */
export async function findPatientForUser(db: Db, patientId: string, userId: string): Promise<PatientForUser | null> {
  const [r] = await db.select({ p: patients, m: patientMembers }).from(patientMembers)
    .innerJoin(patients, eq(patients.id, patientMembers.patientId))
    .where(and(eq(patientMembers.patientId, patientId), eq(patientMembers.userId, userId))).limit(1);
  return r ? { patient: r.p, membership: { role: r.m.role, roles: rolesOf(r.m) } } : null;
}

export async function getEscalationSettings(db: Db, patientId: string): Promise<EscalationSettings> {
  const map = await getEscalationSettingsMany(db, [patientId]);
  return map.get(patientId) ?? DEFAULT_ESCALATION;
}

/** Settings for several patients in one query. */
export async function getEscalationSettingsMany(db: Db, patientIds: readonly string[]): Promise<Map<string, EscalationSettings>> {
  if (patientIds.length === 0) return new Map();
  const rows = await db.select().from(escalationSettings).where(inArray(escalationSettings.patientId, [...patientIds]));
  return new Map(rows.map((r) => [r.patientId, {
    repeatPatient: r.repeatPatient, caregiver: r.caregiver, group: groupDelay(r.groupDelay),
    finalCaregiver: r.finalCaregiver, close: r.closeAfter, nightStart: hhmm(r.nightStart), nightEnd: hhmm(r.nightEnd),
    hideDrugNames: r.hideDrugNames, notifyGroupOnTaken: r.notifyGroupOnTaken, lowStockRounds: r.lowStockRounds,
  }]));
}

/** The column has a CHECK (20, 30, 45); anything else means the database was edited by hand. */
function groupDelay(v: number): EscalationSettings['group'] {
  if (v === 20 || v === 30 || v === 45) return v;
  throw new Error(`escalation_settings.group_delay has an invalid value: ${v}`);
}

/**
 * Medications of several patients that were in effect at some point since `since` (archived ones
 * included), in one query. `medsAt` in the domain picks the ones that count for each round.
 */
export async function medicationsSince(db: Db, patientIds: readonly string[], since: Date): Promise<MedicationRow[]> {
  if (patientIds.length === 0) return [];
  return db.select().from(medications)
    .where(and(inArray(medications.patientId, [...patientIds]), or(isNull(medications.archivedAt), gt(medications.archivedAt, since))))
    .orderBy(asc(medications.createdAt));
}

/** Schedules are changed by hand, a few times a year; this bounds the history read per request. */
export const SCHEDULE_VERSIONS_MAX = 200;

/** Every schedule of a patient, oldest first (FR-SET-2). */
export async function scheduleVersions(db: Db, patientId: string): Promise<ScheduleVersion[]> {
  const rows = await db.select().from(patientSchedules).where(eq(patientSchedules.patientId, patientId))
    .orderBy(desc(patientSchedules.effectiveAt), desc(patientSchedules.createdAt)).limit(SCHEDULE_VERSIONS_MAX);
  return rows.reverse().map((r) => ({
    effectiveAt: r.effectiveAt,
    schedule: { morning: hhmm(r.morning), noon: hhmm(r.noon), evening: hhmm(r.evening), bedtime: hhmm(r.bedtime) },
  }));
}

/** Save a new schedule from `at`: a new version plus the current times on the patient row. */
export async function saveSchedule(tx: Db, patientId: string, schedule: Schedule, at: Date, userId: string): Promise<void> {
  await tx.insert(patientSchedules).values({ patientId, effectiveAt: at, createdBy: userId, ...schedule });
  await tx.update(patients).set({
    scheduleMorning: schedule.morning, scheduleNoon: schedule.noon, scheduleEvening: schedule.evening,
    scheduleBedtime: schedule.bedtime, updatedAt: at,
  }).where(eq(patients.id, patientId));
}

export type EscalationPatch = Partial<Pick<EscalationSettings,
  'group' | 'hideDrugNames' | 'notifyGroupOnTaken' | 'nightStart' | 'nightEnd' | 'lowStockRounds'>>;

export async function updateEscalationSettings(tx: Db, patientId: string, p: EscalationPatch, at: Date): Promise<void> {
  await tx.update(escalationSettings).set({
    groupDelay: p.group, hideDrugNames: p.hideDrugNames, notifyGroupOnTaken: p.notifyGroupOnTaken,
    nightStart: p.nightStart, nightEnd: p.nightEnd, lowStockRounds: p.lowStockRounds, updatedAt: at,
  }).where(eq(escalationSettings.patientId, patientId));
}
