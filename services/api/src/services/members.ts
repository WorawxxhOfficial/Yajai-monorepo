/** Team members and invite links (FR-SET-1, BRD 9.2, BRD 15 Q16). */
import {
  INVITE_DAYS, PATIENTS_PER_USER_MAX, type CreateInviteBodySchema, type Member,
} from '@yajai/contract';
import type { z } from 'zod';
import { newToken } from '../crypto';
import type { Db } from '../db/client';
import { appendAudit } from '../db/repositories/audit';
import {
  countCaregivers, deleteMember, findMember, insertInvite, insertMember, listMembers, lockAndCountPatientsOfUser,
  lockOpenInvite, markInviteUsed, type MemberRow,
} from '../db/repositories/members';
import { lockPatient } from '../db/repositories/patients';
import type { Deps } from '../deps';
import { groupOfPatient, linksOfOwners } from '../db/repositories/line';
import { AppError } from '../errors';
import { groupLabel } from './views';
import { tokenHash } from '../http/session';

type CreateInviteInput = z.output<typeof CreateInviteBodySchema>;

const DAY_MS = 24 * 60 * 60 * 1000;

const memberDto = (m: MemberRow, me: string, linked: ReadonlySet<string>): Member => ({
  userId: m.userId, displayName: m.displayName, role: m.role, relation: m.relation, lineLinked: linked.has(m.userId), isMe: m.userId === me,
});

export async function membersOf(db: Db, patientId: string, me: string) {
  const members = await listMembers(db, patientId);
  const [links, group] = await Promise.all([linksOfOwners(db, 'user', members.map((m) => m.userId)), groupOfPatient(db, patientId)]);
  const linked = new Set(links.map((l) => l.ownerId));
  return {
    items: members.map((m) => memberDto(m, me, linked)),
    lineGroup: group ? { name: groupLabel(group) ?? '', linkedAt: group.linkedAt.toISOString() } : null,
  };
}

/** Refuse when the user already belongs to the most patients one account may have. */
export async function ensurePatientRoom(tx: Db, userId: string): Promise<void> {
  if (await lockAndCountPatientsOfUser(tx, userId) >= PATIENTS_PER_USER_MAX) {
    throw new AppError('PATIENT_LIMIT_REACHED', { max: PATIENTS_PER_USER_MAX });
  }
}

/** A one-time link valid for INVITE_DAYS; only the token's HMAC is stored. */
export async function createInvite(deps: Deps, tx: Db, c: { patientId: string; userId: string; body: CreateInviteInput }) {
  const now = deps.clock.now();
  const token = newToken();
  const expiresAt = new Date(now.getTime() + INVITE_DAYS * DAY_MS);
  await insertInvite(tx, {
    patientId: c.patientId, tokenHash: tokenHash(deps.env.SESSION_SECRET, token), role: c.body.role,
    relation: c.body.relation ?? null, expiresAt, createdBy: c.userId, at: now,
  });
  await appendAudit(tx, {
    actorType: 'user', actorId: c.userId, action: 'member.invite', targetType: 'patient', targetId: c.patientId,
    details: { role: c.body.role }, at: now,
  });
  return { url: `${deps.env.PUBLIC_URL}/#/invite/${token}`, expiresAt: expiresAt.toISOString() };
}

/**
 * Join the patient's team. An unknown, used or expired token is INVITE_INVALID. Someone who is already a
 * member keeps their role and the invite stays unused, so it can still go to the person it was meant for.
 */
export async function acceptInvite(deps: Deps, tx: Db, userId: string, token: string): Promise<{ patientId: string }> {
  const now = deps.clock.now();
  const invite = await lockOpenInvite(tx, tokenHash(deps.env.SESSION_SECRET, token));
  if (!invite || invite.expiresAt.getTime() <= now.getTime()) throw new AppError('INVITE_INVALID');
  const patientId = invite.patientId;
  if (await findMember(tx, patientId, userId)) return { patientId };
  await ensurePatientRoom(tx, userId);
  await insertMember(tx, { patientId, userId, role: invite.role, relation: invite.relation, at: now });
  await markInviteUsed(tx, invite.id, userId, now);
  await appendAudit(tx, {
    actorType: 'user', actorId: userId, action: 'member.join', targetType: 'patient', targetId: patientId,
    details: { role: invite.role, inviteId: invite.id }, at: now,
  });
  return { patientId };
}

/** Remove a member; the team must keep at least one caregiver. */
export async function removeMember(deps: Deps, tx: Db, c: { patientId: string; actorId: string; userId: string }): Promise<void> {
  await lockPatient(tx, c.patientId);
  const member = await findMember(tx, c.patientId, c.userId);
  if (!member) throw new AppError('NOT_FOUND');
  if (member.role === 'caregiver' && await countCaregivers(tx, c.patientId) <= 1) throw new AppError('LAST_CAREGIVER');
  await deleteMember(tx, c.patientId, c.userId);
  await appendAudit(tx, {
    actorType: 'user', actorId: c.actorId, action: 'member.remove', targetType: 'patient', targetId: c.patientId,
    details: { userId: c.userId, role: member.role }, at: deps.clock.now(),
  });
}
