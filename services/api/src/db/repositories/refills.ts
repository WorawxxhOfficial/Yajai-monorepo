/** Refill sessions and cycles (BRD 4.8, table `refill_cycles`). */
import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { required } from '@yajai/domain';
import type { Db } from '../client';
import { refillCycles } from '../schema';

export type RefillRow = typeof refillCycles.$inferSelect;

/** The cycle the device holds now: the latest completed one, or null before the first refill. */
export async function currentCycle(db: Db, patientId: string): Promise<RefillRow | null> {
  const [row] = await db.select().from(refillCycles)
    .where(and(eq(refillCycles.patientId, patientId), isNotNull(refillCycles.completedAt)))
    .orderBy(desc(refillCycles.completedAt)).limit(1);
  return row ?? null;
}

/** Current cycles of several patients, one query (overview). */
export async function currentCycles(db: Db, patientIds: readonly string[]): Promise<Map<string, RefillRow>> {
  const out = new Map<string, RefillRow>();
  if (patientIds.length === 0) return out;
  const rows = await db.selectDistinctOn([refillCycles.patientId]).from(refillCycles)
    .where(and(inArray(refillCycles.patientId, [...patientIds]), isNotNull(refillCycles.completedAt)))
    .orderBy(refillCycles.patientId, desc(refillCycles.completedAt));
  for (const r of rows) out.set(r.patientId, r);
  return out;
}

/** The refill in progress, locked for the caller's transaction; null when none. */
export async function lockOpenRefill(tx: Db, patientId: string): Promise<RefillRow | null> {
  const [row] = await tx.select().from(refillCycles)
    .where(and(eq(refillCycles.patientId, patientId), isNull(refillCycles.completedAt), isNull(refillCycles.cancelledAt)))
    .limit(1).for('update');
  return row ?? null;
}

export async function findOpenRefill(db: Db, patientId: string): Promise<RefillRow | null> {
  const [row] = await db.select().from(refillCycles)
    .where(and(eq(refillCycles.patientId, patientId), isNull(refillCycles.completedAt), isNull(refillCycles.cancelledAt)))
    .limit(1);
  return row ?? null;
}

export async function insertRefill(
  tx: Db, r: { patientId: string; startDate: string; plan: number[]; slotPills: number[]; createdBy: string; at: Date },
): Promise<RefillRow> {
  const [row] = await tx.insert(refillCycles).values({ ...r, createdAt: r.at }).returning();
  return required(row, 'inserted refill');
}

export async function updateRefill(
  tx: Db, id: string, patch: Partial<Pick<RefillRow, 'step' | 'readySlot' | 'completedAt' | 'cancelledAt'>>,
): Promise<void> {
  await tx.update(refillCycles).set(patch).where(eq(refillCycles.id, id));
}
