/**
 * Forgotten passwords (FR-AUTH-4). There is no mail server: a link goes to the user's linked LINE chat, or a
 * caregiver of the same team makes one to hand over, or the operator runs `pnpm reset-password`.
 * Links are one-time, last 60 minutes, and only their hash is stored.
 */
import { PASSWORD_RESET_MINUTES, type PasswordResetBody, type PasswordResetLink } from '@yajai/contract';
import { addMinutes } from '@yajai/domain';
import { newToken } from '../crypto';
import type { Db } from '../db/client';
import { appendAudit } from '../db/repositories/audit';
import { linksOfOwners } from '../db/repositories/line';
import { findMember } from '../db/repositories/members';
import { applyPasswordReset, insertPasswordReset, lockLiveReset, resetsSince } from '../db/repositories/passwordResets';
import { clearLoginFailures, findUserByEmail, findUserById } from '../db/repositories/users';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { tokenHash } from '../http/session';
import { resetLinkMessage } from '../notify/messages';
import { hashPassword } from './passwords';

/** Links per user per hour sent over LINE; more requests are answered the same way but send nothing. */
export const RESET_REQUESTS_PER_HOUR = 3;

/** Make a link for `userId`. `createdBy` is the teammate who made it, or null. */
export async function makeResetLink(deps: Pick<Deps, 'env' | 'clock'>, tx: Db, userId: string, createdBy: string | null): Promise<PasswordResetLink> {
  const now = deps.clock.now();
  const token = newToken();
  const expiresAt = addMinutes(now, PASSWORD_RESET_MINUTES);
  await insertPasswordReset(tx, { userId, tokenHash: tokenHash(deps.env.SESSION_SECRET, token), createdBy, expiresAt, at: now });
  await appendAudit(tx, {
    actorType: createdBy ? 'user' : 'system', actorId: createdBy, action: 'auth.reset_link', targetType: 'user', targetId: userId, details: {}, at: now,
  });
  return { url: `${deps.env.PUBLIC_URL}/#/reset/${token}`, expiresAt: expiresAt.toISOString() };
}

export interface ResetLog { warn: (o: object, msg: string) => void }

/**
 * "ลืมรหัสผ่าน": the answer never says whether the email exists or is linked to LINE (as with login, FR-AUTH-1).
 * Returns whether a link was sent, for tests and logs only.
 */
export async function requestReset(deps: Deps, email: string, log: ResetLog): Promise<boolean> {
  const db = deps.database.db;
  const now = deps.clock.now();
  const user = await findUserByEmail(db, email);
  if (!user?.passwordHash) return false;
  const links = await linksOfOwners(db, 'user', [user.id]);
  if (links.length === 0) return false;
  if (await resetsSince(db, user.id, addMinutes(now, -60)) >= RESET_REQUESTS_PER_HOUR) return false;
  const link = await db.transaction((tx) => makeResetLink(deps, tx, user.id, null));
  let sent = false;
  for (const l of links) {
    const result = await deps.notifier.pushLine(l.lineUserId, resetLinkMessage(link.url, PASSWORD_RESET_MINUTES));
    if (result.ok) sent = true;
    else log.warn({ error: result.error }, 'reset link not sent over LINE');
  }
  return sent;
}

/** A caregiver makes a link for another member of a patient they manage (FR-AUTH-4). */
export async function teammateResetLink(deps: Deps, tx: Db, callerId: string, patientId: string, targetId: string): Promise<PasswordResetLink> {
  if (targetId === callerId) throw new AppError('FORBIDDEN');
  const [member, target] = await Promise.all([findMember(tx, patientId, targetId), findUserById(tx, targetId)]);
  if (!member || !target) throw new AppError('NOT_FOUND');
  // an account without a password (Google only) has nothing to reset
  if (!target.passwordHash) throw new AppError('FORBIDDEN');
  return makeResetLink(deps, tx, targetId, callerId);
}

/** Set a new password from a link; every session of that user ends (FR-AUTH-3). */
export async function resetPassword(deps: Deps, body: PasswordResetBody): Promise<void> {
  const now = deps.clock.now();
  const passwordHash = await hashPassword(body.password);
  await deps.database.db.transaction(async (tx) => {
    const reset = await lockLiveReset(tx, tokenHash(deps.env.SESSION_SECRET, body.token), now);
    if (!reset) throw new AppError('RESET_LINK_INVALID');
    const user = await findUserById(tx, reset.userId);
    if (!user) throw new AppError('RESET_LINK_INVALID');
    await applyPasswordReset(tx, user.id, passwordHash, now);
    if (user.email) await clearLoginFailures(tx, user.email);
    await appendAudit(tx, { actorType: 'user', actorId: user.id, action: 'auth.password_reset', targetType: 'user', targetId: user.id, details: {}, at: now });
  });
}
