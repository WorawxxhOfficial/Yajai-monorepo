/** Urgent alerts (BRD 4.6, table `urgent_alerts`). */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { required } from '@yajai/domain';
import type { Db } from '../client';
import { urgentAlerts } from '../schema';

export type UrgentAlertRow = typeof urgentAlerts.$inferSelect;

export async function findUrgentAlert(db: Db, patientId: string, lastMissedRound: string): Promise<UrgentAlertRow | undefined> {
  const [row] = await db.select().from(urgentAlerts)
    .where(and(eq(urgentAlerts.patientId, patientId), eq(urgentAlerts.lastMissedRound, lastMissedRound)));
  return row;
}

/**
 * Acknowledge the alert of one streak, creating its row if the worker has not raised it yet.
 * Returns false when it was already acknowledged (someone else was first).
 */
export async function ackUrgentAlert(
  tx: Db, a: { patientId: string; lastMissedRound: string; raisedAt: Date; userId: string; at: Date },
): Promise<boolean> {
  await tx.insert(urgentAlerts).values({ patientId: a.patientId, lastMissedRound: a.lastMissedRound, raisedAt: a.raisedAt })
    .onConflictDoNothing();
  const updated = await tx.update(urgentAlerts).set({ ackedBy: a.userId, ackedAt: a.at, updatedAt: sql`now()` })
    .where(and(eq(urgentAlerts.patientId, a.patientId), eq(urgentAlerts.lastMissedRound, a.lastMissedRound), isNull(urgentAlerts.ackedAt)))
    .returning({ id: urgentAlerts.id });
  return updated.length === 1;
}

/** Raise the alert of a streak; returns the row and whether this call created it (BRD 4.6). */
export async function raiseUrgentAlert(
  tx: Db, a: { patientId: string; lastMissedRound: string; raisedAt: Date },
): Promise<{ row: UrgentAlertRow; created: boolean }> {
  const [created] = await tx.insert(urgentAlerts).values(a).onConflictDoNothing().returning();
  if (created) return { row: created, created: true };
  const row = await findUrgentAlert(tx, a.patientId, a.lastMissedRound);
  return { row: required(row, 'urgent alert after conflict'), created: false };
}

/** Count one more repeat of an alert that nobody acknowledged. */
export async function bumpUrgentRenotify(tx: Db, id: string): Promise<number> {
  const [row] = await tx.update(urgentAlerts).set({ renotifyCount: sql`${urgentAlerts.renotifyCount} + 1`, updatedAt: sql`now()` })
    .where(and(eq(urgentAlerts.id, id), isNull(urgentAlerts.ackedAt))).returning({ n: urgentAlerts.renotifyCount });
  return row ? row.n : 0;
}
