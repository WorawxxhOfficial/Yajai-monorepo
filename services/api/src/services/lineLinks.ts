/** LINE linking from the app (FR-LINE-1…3, FR-LINE-7): one-time codes, status, and removing the care group. */
import { createHash, randomInt } from 'node:crypto';
import { LINK_CODE_MINUTES, type LineStatus, type LinkCodeResponse } from '@yajai/contract';
import { addMinutes } from '@yajai/domain';
import type { Db } from '../db/client';
import { appendAudit } from '../db/repositories/audit';
import {
  deleteLineGroup, groupOfPatient, insertLinkCode, linksOfOwners, lockLiveCode,
} from '../db/repositories/line';
import type { Deps } from '../deps';
import { AppError } from '../errors';

/** Only a hash of a code is stored (BRD 8). */
export const hashLinkCode = (code: string) => createHash('sha256').update(`yajai-link:${code}`).digest('hex');

/** A free 6-digit code; a clash with another live code is retried, so a code always names one link. */
const CODE_TRIES = 5;

export type LinkTarget = { purpose: 'private'; patientId: null } | { purpose: 'private' | 'group'; patientId: string };

export async function issueLinkCode(deps: Deps, tx: Db, userId: string, t: LinkTarget): Promise<LinkCodeResponse> {
  const now = deps.clock.now();
  for (let i = 0; i < CODE_TRIES; i++) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const codeHash = hashLinkCode(code);
    if (await lockLiveCode(tx, codeHash, now)) continue;
    const expiresAt = addMinutes(now, LINK_CODE_MINUTES);
    await insertLinkCode(tx, { codeHash, purpose: t.purpose, patientId: t.patientId, userId, expiresAt, at: now });
    await appendAudit(tx, {
      actorType: 'user', actorId: userId, action: 'line.link_code', targetType: t.patientId ? 'patient' : 'user',
      targetId: t.patientId ?? userId, details: { purpose: t.purpose }, at: now,
    });
    return {
      code, expiresAt: expiresAt.toISOString(),
      instruction: t.purpose === 'group' ? `ผูก ${code}` : code,
      botBasicId: deps.env.LINE_BOT_BASIC_ID ?? null,
    };
  }
  throw new Error('no free link code after several tries');
}

export async function lineStatus(deps: Deps, db: Db, userId: string, patientId: string): Promise<LineStatus> {
  const [mine, patient, group] = await Promise.all([
    linksOfOwners(db, 'user', [userId]), linksOfOwners(db, 'patient', [patientId]), groupOfPatient(db, patientId),
  ]);
  return {
    meLinked: mine.length > 0, patientLinked: patient.length > 0, groupLinked: group !== null, groupName: group?.name ?? null,
    botBasicId: deps.env.LINE_BOT_BASIC_ID ?? null,
  };
}

/** Stop sending to the patient's care group (the bot stays in the group until someone removes it). */
export async function unlinkGroup(deps: Deps, tx: Db, userId: string, patientId: string): Promise<void> {
  const group = await groupOfPatient(tx, patientId);
  if (!group) throw new AppError('NOT_FOUND');
  await deleteLineGroup(tx, group.lineGroupId);
  await appendAudit(tx, {
    actorType: 'user', actorId: userId, action: 'line.group_unlink', targetType: 'patient', targetId: patientId, details: {}, at: deps.clock.now(),
  });
}
