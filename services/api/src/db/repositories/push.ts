/** Web Push subscriptions (FR-PUSH, table `push_subscriptions`). */
import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../client';
import { pushSubscriptions } from '../schema';

export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;

/** Subscriptions kept per user; a new one past this replaces the oldest. */
export const PUSH_SUBSCRIPTIONS_PER_USER = 10;

/** Save a browser's subscription for this user; the same endpoint moves to the newest user that saved it. */
export async function upsertSubscription(
  tx: Db, s: { userId: string; endpoint: string; p256dh: string; auth: string; userAgent: string | null },
): Promise<void> {
  await tx.insert(pushSubscriptions).values(s)
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId: s.userId, p256dh: s.p256dh, auth: s.auth, userAgent: s.userAgent } });
  const rows = await tx.select({ id: pushSubscriptions.id }).from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, s.userId)).orderBy(pushSubscriptions.createdAt);
  const extra = rows.slice(0, Math.max(0, rows.length - PUSH_SUBSCRIPTIONS_PER_USER)).map((r) => r.id);
  if (extra.length > 0) await tx.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, extra));
}

export async function deleteSubscription(tx: Db, userId: string, endpoint: string): Promise<void> {
  await tx.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
}

export async function deleteSubscriptionById(tx: Db, id: string): Promise<void> {
  await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.id, id));
}

export async function findSubscription(db: Db, id: string): Promise<PushSubscriptionRow | null> {
  const [row] = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.id, id)).limit(1);
  return row ?? null;
}

export async function subscriptionsOfUsers(db: Db, userIds: readonly string[]): Promise<PushSubscriptionRow[]> {
  if (userIds.length === 0) return [];
  return db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, [...userIds]));
}
