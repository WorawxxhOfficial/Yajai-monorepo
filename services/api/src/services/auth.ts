/** Email registration and login (FR-AUTH-1). */
import type { LoginBody, Me, RegisterBody } from '@yajai/contract';
import { addMinutes, loginLockedUntil, LOGIN_LOOKBACK_MINUTES } from '@yajai/domain';
import {
  clearLoginFailures, findUserByEmail, insertUser, loginFailuresSince, recordLoginFailure, type UserRow,
} from '../db/repositories/users';
import { linksOfOwners } from '../db/repositories/line';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { hashPassword, verifyPassword } from './passwords';

export async function meDto(deps: Deps, u: UserRow): Promise<Me> {
  const links = await linksOfOwners(deps.database.db, 'user', [u.id]);
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    lineLinked: links.length > 0,
    isOperator: u.email !== null && deps.env.OPERATOR_EMAILS.includes(u.email),
  };
}

export async function register(deps: Deps, body: RegisterBody): Promise<UserRow> {
  const passwordHash = await hashPassword(body.password);
  const user = await insertUser(deps.database.db, { email: body.email, passwordHash, displayName: body.displayName });
  if (!user) throw new AppError('EMAIL_TAKEN');
  return user;
}

/**
 * Same answer for "no such email" and "wrong password"; 5 failures in 15 minutes lock the email for
 * 15 minutes whether or not it exists, so the lock does not reveal accounts either.
 */
export async function login(deps: Deps, body: LoginBody): Promise<UserRow> {
  const db = deps.database.db;
  const now = deps.clock.now();
  const failures = await loginFailuresSince(db, body.email, addMinutes(now, -LOGIN_LOOKBACK_MINUTES));
  const lockedUntil = loginLockedUntil(failures, now);
  if (lockedUntil) throw new AppError('ACCOUNT_LOCKED', { until: lockedUntil.toISOString() });
  const user = await findUserByEmail(db, body.email);
  const ok = await verifyPassword(user?.passwordHash ?? null, body.password);
  if (!user || !ok) {
    await recordLoginFailure(db, body.email, now);
    throw new AppError('INVALID_CREDENTIALS');
  }
  await clearLoginFailures(db, body.email);
  return user;
}
