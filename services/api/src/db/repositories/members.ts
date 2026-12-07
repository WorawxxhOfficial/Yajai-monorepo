/** Members of a patient's team and one-time invite links (FR-SET-1, BRD 8). */
import { and, asc, count, eq, isNull } from 'drizzle-orm';
import type { AppRole } from '@yajai/contract';
import type { Db } from '../client';
import { invites, patientMembers, users } from '../schema';

export type InviteRow = typeof invites.$inferSelect;

/** A team is small (family plus helpers); the list is bounded so a bad row count cannot flood a response. */
export const MEMBERS_PER_PATIENT_MAX = 50;

export interface MemberRow {
  userId: string;
  displayName: string;
  role: AppRole;
  isSelf: boolean;
  relation: string | null;
}

const memberColumns = {
  userId: patientMembers.userId, displayName: users.displayName, role: patientMembers.role,
  isSelf: patientMembers.isSelf, relation: patientMembers.relation,
};

/** Members of one patient, oldest first. */
export async function listMembers(db: Db, patientId: string): Promise<MemberRow[]> {
  return db.select(memberColumns).from(patientMembers)
    .innerJoin(users, eq(users.id, patientMembers.userId))
    .where(eq(patientMembers.patientId, patientId))
    .orderBy(asc(patientMembers.createdAt), asc(patientMembers.userId))
    .limit(MEMBERS_PER_PATIENT_MAX);
}

export async function countCaregivers(tx: Db, patientId: string): Promise<number> {
  const [r] = await tx.select({ n: count() }).from(patientMembers)
    .where(and(eq(patientMembers.patientId, patientId), eq(patientMembers.role, 'caregiver')));
  return r?.n ?? 0;
}

export async function findMember(tx: Db, patientId: string, userId: string): Promise<MemberRow | null> {
  const [r] = await tx.select(memberColumns).from(patientMembers)
    .innerJoin(users, eq(users.id, patientMembers.userId))
    .where(and(eq(patientMembers.patientId, patientId), eq(patientMembers.userId, userId))).limit(1);
  return r ?? null;
}

export async function deleteMember(tx: Db, patientId: string, userId: string): Promise<void> {
  await tx.delete(patientMembers).where(and(eq(patientMembers.patientId, patientId), eq(patientMembers.userId, userId)));
}

export async function insertMember(
  tx: Db, m: { patientId: string; userId: string; role: AppRole; relation: string | null; at: Date },
): Promise<void> {
  await tx.insert(patientMembers).values({ patientId: m.patientId, userId: m.userId, role: m.role, relation: m.relation, createdAt: m.at });
}

/**
 * How many patients the user belongs to, after locking the user row so two joins or creates by the same
 * user cannot both pass the cap (BRD 15 Q16).
 */
export async function lockAndCountPatientsOfUser(tx: Db, userId: string): Promise<number> {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
  const [r] = await tx.select({ n: count() }).from(patientMembers).where(eq(patientMembers.userId, userId));
  return r?.n ?? 0;
}

export async function insertInvite(
  tx: Db, i: { patientId: string; tokenHash: string; role: AppRole; relation: string | null; expiresAt: Date; createdBy: string; at: Date },
): Promise<void> {
  await tx.insert(invites).values({
    patientId: i.patientId, tokenHash: i.tokenHash, role: i.role, relation: i.relation,
    expiresAt: i.expiresAt, createdBy: i.createdBy, createdAt: i.at,
  });
}

/** The unused invite with this token hash, locked until the caller's transaction ends; null if none. */
export async function lockOpenInvite(tx: Db, tokenHash: string): Promise<InviteRow | null> {
  const [r] = await tx.select().from(invites)
    .where(and(eq(invites.tokenHash, tokenHash), isNull(invites.usedAt))).limit(1).for('update');
  return r ?? null;
}

export async function markInviteUsed(tx: Db, id: string, userId: string, at: Date): Promise<void> {
  await tx.update(invites).set({ usedAt: at, usedBy: userId }).where(eq(invites.id, id));
}
