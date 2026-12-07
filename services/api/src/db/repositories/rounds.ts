/** Round records (BRD 4.1, table `round_records`). */
import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { DateKey, RoundKey } from '@yajai/contract';
import { required } from '@yajai/domain';
import type { Db } from '../client';
import { roundRecords, type StoredSnooze } from '../schema';

export type RoundRecordRow = typeof roundRecords.$inferSelect;

/** Records of several patients between two dates (inclusive). At most 4 per patient per day. */
export async function roundRecordsBetween(db: Db, patientIds: readonly string[], from: DateKey, to: DateKey): Promise<RoundRecordRow[]> {
  if (patientIds.length === 0) return [];
  return db.select().from(roundRecords).where(and(
    inArray(roundRecords.patientId, [...patientIds]), gte(roundRecords.date, from), lte(roundRecords.date, to),
  ));
}

/**
 * Lock the record of one round for the rest of the transaction, creating an empty one if needed.
 * Two people acting on the same round at once are served one after the other (FR-D2-5).
 */
export async function lockRoundRecord(tx: Db, patientId: string, date: DateKey, round: RoundKey): Promise<RoundRecordRow> {
  await tx.insert(roundRecords).values({ patientId, date, round }).onConflictDoNothing();
  const [row] = await tx.select().from(roundRecords)
    .where(and(eq(roundRecords.patientId, patientId), eq(roundRecords.date, date), eq(roundRecords.round, round)))
    .for('update');
  return required(row, 'locked round record');
}

export type OutcomeUpdate = Pick<RoundRecordRow, 'outcome' | 'outcomeAt' | 'byUserId' | 'byLineUserId' | 'via' | 'skipReason'>;

export async function setRoundOutcome(tx: Db, patientId: string, date: DateKey, round: RoundKey, u: OutcomeUpdate): Promise<RoundRecordRow> {
  const [row] = await tx.update(roundRecords).set({ ...u, updatedAt: sql`now()` })
    .where(and(eq(roundRecords.patientId, patientId), eq(roundRecords.date, date), eq(roundRecords.round, round)))
    .returning();
  return required(row, 'updated round record');
}

/** Append one snooze to a locked round record (BRD 4.4). */
export async function appendSnooze(tx: Db, patientId: string, date: DateKey, round: RoundKey, snooze: StoredSnooze): Promise<RoundRecordRow> {
  const [row] = await tx.update(roundRecords)
    .set({ snoozes: sql`${roundRecords.snoozes} || ${JSON.stringify([snooze])}::jsonb`, updatedAt: sql`now()` })
    .where(and(eq(roundRecords.patientId, patientId), eq(roundRecords.date, date), eq(roundRecords.round, round)))
    .returning();
  return required(row, 'snoozed round record');
}

/** Record who in the LINE group took the round (BRD 4.5), on a locked round record. */
export async function setRoundClaim(tx: Db, patientId: string, date: DateKey, round: RoundKey, lineUserId: string, at: Date): Promise<RoundRecordRow> {
  const [row] = await tx.update(roundRecords).set({ claimedByLineUserId: lineUserId, claimedAt: at, updatedAt: sql`now()` })
    .where(and(eq(roundRecords.patientId, patientId), eq(roundRecords.date, date), eq(roundRecords.round, round)))
    .returning();
  return required(row, 'claimed round record');
}
