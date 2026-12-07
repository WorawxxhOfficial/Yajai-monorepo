/** Everything stored about one patient, for `pnpm export-patient` (FR-OPS-2, the right to one's data). */
import { asc, eq, like, or } from 'drizzle-orm';
import type { Db } from '../client';
import {
  auditLog, devices, escalationSettings, medications, notifications, patientMembers, patients, patientSchedules, refillCycles, roundRecords,
  urgentAlerts, users,
} from '../schema';

/** Rows are per patient and bounded by its history (4 rounds a day); an export runs by hand, off the hot path. */
export async function patientExportRows(db: Db, patientId: string) {
  const [patient] = await db.select().from(patients).where(eq(patients.id, patientId));
  if (!patient) return null;
  return {
    patient,
    members: await db.select({ name: users.displayName, role: patientMembers.role, relation: patientMembers.relation, since: patientMembers.createdAt })
      .from(patientMembers).innerJoin(users, eq(users.id, patientMembers.userId)).where(eq(patientMembers.patientId, patientId)),
    medications: await db.select().from(medications).where(eq(medications.patientId, patientId)).orderBy(asc(medications.createdAt)),
    schedules: await db.select().from(patientSchedules).where(eq(patientSchedules.patientId, patientId)).orderBy(asc(patientSchedules.effectiveAt)),
    settings: await db.select().from(escalationSettings).where(eq(escalationSettings.patientId, patientId)),
    rounds: await db.select().from(roundRecords).where(eq(roundRecords.patientId, patientId)).orderBy(asc(roundRecords.date)),
    urgentAlerts: await db.select().from(urgentAlerts).where(eq(urgentAlerts.patientId, patientId)),
    refills: await db.select().from(refillCycles).where(eq(refillCycles.patientId, patientId)),
    notifications: await db.select({
      date: notifications.date, round: notifications.round, step: notifications.step, channel: notifications.channel,
      recipientKind: notifications.recipientKind, status: notifications.status, sentAt: notifications.sentAt,
    }).from(notifications).where(eq(notifications.patientId, patientId)),
    devices: await db.select({ id: devices.id, fw: devices.fw }).from(devices).where(eq(devices.patientId, patientId)),
    activity: await db.select({ at: auditLog.at, action: auditLog.action, actorType: auditLog.actorType }).from(auditLog)
      .where(or(eq(auditLog.targetId, patientId), like(auditLog.targetId, `${patientId}/%`))).orderBy(asc(auditLog.at)),
  };
}
