/** Users, sessions and login failures (FR-AUTH-1, FR-AUTH-3). */
import { and, eq, gte, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../client';
import { loginFailures, sessions, users } from '../schema';

export type UserRow = typeof users.$inferSelect;

export async function findUserByEmail(db: Db, email: string): Promise<UserRow | null> {
  const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  return row ?? null;
}

export async function findUserByGoogleSub(db: Db, sub: string): Promise<UserRow | null> {
  const [row] = await db.select().from(users).where(eq(users.googleSub, sub)).limit(1);
  return row ?? null;
}

/** Link a Google account to a user who has none yet; returns null when the user already has one. */
export async function linkGoogleSub(db: Db, userId: string, sub: string): Promise<UserRow | null> {
  const [row] = await db.update(users).set({ googleSub: sub }).where(and(eq(users.id, userId), isNull(users.googleSub))).returning();
  return row ?? null;
}

/** A user who signs in with Google only (no password). Returns null when the sub or email is taken meanwhile. */
export async function insertGoogleUser(db: Db, u: { googleSub: string; email: string | null; displayName: string }): Promise<UserRow | null> {
  const [row] = await db.insert(users).values(u).onConflictDoNothing().returning();
  return row ?? null;
}

/** Insert a user; returns null when the email is already taken. */
export async function insertUser(db: Db, u: { email: string; passwordHash: string; displayName: string }): Promise<UserRow | null> {
  const [row] = await db.insert(users).values(u).onConflictDoNothing({ target: users.email }).returning();
  return row ?? null;
}

export async function recordLoginFailure(db: Db, email: string, at: Date): Promise<void> {
  await db.insert(loginFailures).values({ email, at });
}

/** Failures for one email since `since`, newest first, at most 50 rows. */
export async function loginFailuresSince(db: Db, email: string, since: Date): Promise<Date[]> {
  const rows = await db.select({ at: loginFailures.at }).from(loginFailures)
    .where(and(eq(loginFailures.email, email), gte(loginFailures.at, since))).orderBy(loginFailures.at).limit(50);
  return rows.map((r) => r.at);
}

export async function clearLoginFailures(db: Db, email: string): Promise<void> {
  await db.delete(loginFailures).where(eq(loginFailures.email, email));
}

export async function insertSession(db: Db, s: { userId: string; tokenHash: string; expiresAt: Date; lastSeenAt: Date }): Promise<void> {
  await db.insert(sessions).values(s);
}

export interface SessionWithUser {
  sessionId: string;
  expiresAt: Date;
  lastSeenAt: Date;
  user: UserRow;
}

/** A session by token hash that has not expired at `now`. */
export async function findLiveSession(db: Db, tokenHash: string, now: Date): Promise<SessionWithUser | null> {
  const [row] = await db.select({ s: sessions, u: users }).from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, tokenHash)).limit(1);
  if (!row || row.s.expiresAt <= now) return null;
  return { sessionId: row.s.id, expiresAt: row.s.expiresAt, lastSeenAt: row.s.lastSeenAt, user: row.u };
}

export async function renewSession(db: Db, sessionId: string, lastSeenAt: Date, expiresAt: Date): Promise<void> {
  await db.update(sessions).set({ lastSeenAt, expiresAt }).where(eq(sessions.id, sessionId));
}

export async function deleteSession(db: Db, tokenHash: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
}


/** Display names for a set of user ids, in one query. */
export async function userNames(db: Db, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, [...ids]));
  return new Map(rows.map((r) => [r.id, r.name]));
}

export async function findUserById(db: Db, id: string): Promise<UserRow | null> {
  const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return row ?? null;
}
