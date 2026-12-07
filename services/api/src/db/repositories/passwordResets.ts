/** Password reset links (FR-AUTH-4, table `password_resets`). */
import { and, count, eq, gt, gte, isNull } from 'drizzle-orm';
import { required } from '@yajai/domain';
import type { Db } from '../client';
import { passwordResets, sessions, users } from '../schema';

export type PasswordResetRow = typeof passwordResets.$inferSelect;

export async function insertPasswordReset(
  tx: Db, r: { userId: string; tokenHash: string; createdBy: string | null; expiresAt: Date; at: Date },
): Promise<void> {
  await tx.insert(passwordResets).values({ userId: r.userId, tokenHash: r.tokenHash, createdBy: r.createdBy, expiresAt: r.expiresAt, createdAt: r.at });
}

/** Links made for a user since a time: bounds how often LINE messages can be triggered by typing an email. */
export async function resetsSince(db: Db, userId: string, since: Date): Promise<number> {
  const [row] = await db.select({ n: count() }).from(passwordResets).where(and(eq(passwordResets.userId, userId), gte(passwordResets.createdAt, since)));
  return required(row, 'count').n;
}

/** An unused, unexpired link, locked for the caller's transaction. */
export async function lockLiveReset(tx: Db, tokenHash: string, now: Date): Promise<PasswordResetRow | null> {
  const [row] = await tx.select().from(passwordResets)
    .where(and(eq(passwordResets.tokenHash, tokenHash), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, now)))
    .limit(1).for('update');
  return row ?? null;
}

/** Set the new password, use up every open link of the user, and end all their sessions. */
export async function applyPasswordReset(tx: Db, userId: string, passwordHash: string, at: Date): Promise<void> {
  await tx.update(users).set({ passwordHash, updatedAt: at }).where(eq(users.id, userId));
  await tx.update(passwordResets).set({ usedAt: at }).where(and(eq(passwordResets.userId, userId), isNull(passwordResets.usedAt)));
  await tx.delete(sessions).where(eq(sessions.userId, userId));
}
