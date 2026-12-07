/**
 * Activity feed sources (FR-HIS-3): round outcomes from `round_records` and app actions from `audit_log`,
 * merged newest first. Both use the keyset `(at, id) < cursor` with byte-wise ids (COLLATE "C"), so pages
 * never skip or repeat an item.
 */
import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Db } from '../client';
import { auditLog, roundRecords } from '../schema';

export interface ActivityCursor { at: Date; id: string }

/** App actions shown in the feed; round actions come from the round records themselves. */
export const FEED_AUDIT_ACTIONS = ['urgent.ack', 'medication.create', 'medication.update', 'medication.delete', 'settings.update'] as const;
export type FeedAuditAction = (typeof FEED_AUDIT_ACTIONS)[number];

const roundKeyId = sql<string>`('round:' || ${roundRecords.date}::text || '_' || ${roundRecords.round}::text) COLLATE "C"`;
const auditKeyId = sql<string>`('audit:' || ${auditLog.id}::text) COLLATE "C"`;
const beforeCursor = (at: unknown, id: unknown, c: ActivityCursor) =>
  sql`(${at}, ${id}) < (${c.at.toISOString()}::timestamptz, ${c.id} COLLATE "C")`;

export async function roundActivity(db: Db, patientId: string, before: ActivityCursor | null, limit: number) {
  return db.select({ row: roundRecords, id: roundKeyId }).from(roundRecords).where(and(
    eq(roundRecords.patientId, patientId), isNotNull(roundRecords.outcomeAt),
    before ? beforeCursor(roundRecords.outcomeAt, roundKeyId, before) : undefined,
  )).orderBy(desc(roundRecords.outcomeAt), desc(roundKeyId)).limit(limit);
}

export async function auditActivity(db: Db, patientId: string, before: ActivityCursor | null, limit: number) {
  return db.select({ row: auditLog, id: auditKeyId }).from(auditLog).where(and(
    eq(auditLog.targetType, 'patient'), eq(auditLog.targetId, patientId), inArray(auditLog.action, [...FEED_AUDIT_ACTIONS]),
    before ? beforeCursor(auditLog.at, auditKeyId, before) : undefined,
  )).orderBy(desc(auditLog.at), desc(auditKeyId)).limit(limit);
}
