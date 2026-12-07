/**
 * Idempotency-Key storage (BRD 9.1, FR-D2-4). The key row is inserted inside the request's transaction,
 * so a concurrent retry with the same key waits on the unique index and then replays the stored answer.
 */
import { and, eq } from 'drizzle-orm';
import type { Db } from '../client';
import { idempotencyKeys } from '../schema';

export type IdempotencyClaim =
  | { kind: 'new' }
  | { kind: 'replay'; statusCode: number; response: unknown }
  | { kind: 'mismatch' };

export async function claimIdempotencyKey(
  tx: Db, k: { key: string; userId: string; route: string; requestHash: string },
): Promise<IdempotencyClaim> {
  const inserted = await tx.insert(idempotencyKeys).values(k).onConflictDoNothing().returning({ key: idempotencyKeys.key });
  if (inserted.length > 0) return { kind: 'new' };
  const [row] = await tx.select().from(idempotencyKeys)
    .where(and(eq(idempotencyKeys.userId, k.userId), eq(idempotencyKeys.key, k.key))).limit(1);
  if (!row || row.route !== k.route || row.requestHash !== k.requestHash || row.statusCode === null) return { kind: 'mismatch' };
  return { kind: 'replay', statusCode: row.statusCode, response: row.response };
}

export async function storeIdempotentResponse(
  tx: Db, k: { key: string; userId: string }, statusCode: number, response: unknown,
): Promise<void> {
  await tx.update(idempotencyKeys).set({ statusCode, response })
    .where(and(eq(idempotencyKeys.userId, k.userId), eq(idempotencyKeys.key, k.key)));
}

