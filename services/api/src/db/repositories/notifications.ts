/** Outgoing messages (BRD 4.3 rule 7, table `notifications`). */
import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { DateKey, RoundKey } from '@yajai/contract';
import type { Db } from '../client';
import { notifications } from '../schema';

export type NotificationRow = typeof notifications.$inferSelect;
export type NewNotification = Omit<typeof notifications.$inferInsert, 'id' | 'status' | 'attempts' | 'sentAt' | 'error' | 'createdAt'>;

/** Rows the sender takes per tick. */
export const SEND_BATCH = 50;

/** Write each message once; a second write of the same (patient, date, round, step, recipient) does nothing. */
export async function insertNotifications(tx: Db, rows: readonly NewNotification[]): Promise<number> {
  if (rows.length === 0) return 0;
  const inserted = await tx.insert(notifications).values([...rows]).onConflictDoNothing().returning({ id: notifications.id });
  return inserted.length;
}

/** Everything already written for one round: for caps, close-out and the round screen. */
export async function roundNotifications(db: Db, patientId: string, date: DateKey, round: RoundKey): Promise<NotificationRow[]> {
  return db.select().from(notifications)
    .where(and(eq(notifications.patientId, patientId), eq(notifications.date, date), eq(notifications.round, round)))
    .orderBy(asc(notifications.createdAt));
}

/** Everything written for one patient between two dates (inclusive): at most 4 rounds × a few steps × recipients a day. */
export async function notificationsBetween(db: Db, patientId: string, from: DateKey, to: DateKey): Promise<NotificationRow[]> {
  return db.select().from(notifications)
    .where(and(eq(notifications.patientId, patientId), gte(notifications.date, from), lte(notifications.date, to)))
    .orderBy(asc(notifications.createdAt));
}

/** A sender holds the rows it took for this long; a crash mid-send lets another tick retry them after it. */
export const SEND_LEASE_MS = 60_000;

/** Pending rows whose time has come, locked so a second worker would skip them. */
export async function takeDue(tx: Db, now: Date): Promise<NotificationRow[]> {
  return tx.select().from(notifications)
    .where(and(eq(notifications.status, 'pending'), lte(notifications.nextAttemptAt, now)))
    .orderBy(asc(notifications.nextAttemptAt)).limit(SEND_BATCH).for('update', { skipLocked: true });
}

/** Take due rows and push their next attempt past the lease, in one transaction, so sends happen outside it. */
export async function leaseDue(db: Db, now: Date): Promise<NotificationRow[]> {
  return db.transaction(async (tx) => {
    const rows = await takeDue(tx, now);
    if (rows.length > 0) {
      await tx.update(notifications).set({ nextAttemptAt: new Date(now.getTime() + SEND_LEASE_MS) })
        .where(inArray(notifications.id, rows.map((r) => r.id)));
    }
    return rows;
  });
}

export async function markSent(tx: Db, id: string, at: Date): Promise<void> {
  await tx.update(notifications).set({ status: 'sent', sentAt: at, attempts: sql`${notifications.attempts} + 1`, error: null })
    .where(eq(notifications.id, id));
}

export async function markRetry(tx: Db, id: string, next: Date, error: string): Promise<void> {
  await tx.update(notifications).set({ nextAttemptAt: next, attempts: sql`${notifications.attempts} + 1`, error })
    .where(eq(notifications.id, id));
}

export async function markFailed(tx: Db, id: string, error: string): Promise<void> {
  await tx.update(notifications).set({ status: 'failed', attempts: sql`${notifications.attempts} + 1`, error })
    .where(eq(notifications.id, id));
}

/** Messages to an address that no longer exists will never go out. */
export async function failPendingTo(tx: Db, recipients: readonly string[], error: string): Promise<void> {
  if (recipients.length === 0) return;
  await tx.update(notifications).set({ status: 'failed', error })
    .where(and(eq(notifications.status, 'pending'), inArray(notifications.recipient, [...recipients])));
}
