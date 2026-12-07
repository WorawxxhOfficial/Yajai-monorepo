/**
 * Server-side sessions in an HttpOnly cookie (FR-AUTH-3). The cookie holds a random token; the database
 * holds only HMAC-SHA256(SESSION_SECRET, token), so a database copy alone cannot be used to log in.
 */
import { createHmac } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { SESSION_COOKIE, SESSION_DAYS } from '@yajai/contract';
import { sessionExpiry, sessionNeedsRenewal } from '@yajai/domain';
import { newToken } from '../crypto';
import { findLiveSession, insertSession, renewSession, type UserRow } from '../db/repositories/users';
import type { Deps } from '../deps';
import { AppError } from '../errors';

export const tokenHash = (secret: string, token: string) =>
  createHmac('sha256', Buffer.from(secret, 'base64')).update(token).digest('hex');

const cookieOptions = (deps: Deps) => ({
  path: '/',
  httpOnly: true,
  secure: deps.env.PUBLIC_URL.startsWith('https://'),
  sameSite: 'lax' as const,
  maxAge: SESSION_DAYS * 24 * 60 * 60,
});

export async function startSession(deps: Deps, reply: FastifyReply, userId: string): Promise<void> {
  const token = newToken();
  const now = deps.clock.now();
  await insertSession(deps.database.db, {
    userId, tokenHash: tokenHash(deps.env.SESSION_SECRET, token), expiresAt: sessionExpiry(now), lastSeenAt: now,
  });
  reply.setCookie(SESSION_COOKIE, token, cookieOptions(deps));
}

export function clearSessionCookie(deps: Deps, reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { ...cookieOptions(deps), maxAge: 0 });
}

export const sessionToken = (req: FastifyRequest): string | null => req.cookies[SESSION_COOKIE] ?? null;

/** The signed-in user, renewing the session on use; throws UNAUTHENTICATED otherwise. */
export async function requireUser(deps: Deps, req: FastifyRequest): Promise<UserRow> {
  const token = sessionToken(req);
  if (!token) throw new AppError('UNAUTHENTICATED');
  const now = deps.clock.now();
  const s = await findLiveSession(deps.database.db, tokenHash(deps.env.SESSION_SECRET, token), now);
  if (!s) throw new AppError('UNAUTHENTICATED');
  if (sessionNeedsRenewal(s.lastSeenAt, now)) await renewSession(deps.database.db, s.sessionId, now, sessionExpiry(now));
  return s.user;
}
