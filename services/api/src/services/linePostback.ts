/**
 * Button presses in LINE (FR-LINE-5, FR-LINE-6, BRD 4.5): the signed postback names the patient and round;
 * who pressed decides what is allowed (BRD 9.4). Every action goes through the same round actions as the app.
 */
import { ERROR_INFO, roundId, type LineSource, type PostbackData } from '@yajai/contract';
import { canAny } from '@yajai/domain';
import type { Db } from '../db/client';
import { findLineGroup, findLineLink } from '../db/repositories/line';
import { findPatient, findPatientForUser, type PatientForUser, type PatientRow } from '../db/repositories/patients';
import { userNames } from '../db/repositories/users';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { replies } from '../notify/messages';
import type { LineMessage } from '../notify/notifier';
import { decodePostback } from '../notify/postback';
import { roundContext } from '../worker/outgoing';
import {
  claimRound, confirmRound, groupConfirmRound, skipRound, snoozeRound, type LineActor,
} from './roundActions';
import { loadContext } from './rounds';
import { ackUrgent } from './urgent';

interface Presser { access: PatientForUser; actor: LineActor }

/** The person who pressed, with what they may do for this patient; null when they may do nothing. */
async function presserOf(tx: Db, source: LineSource, patient: PatientRow): Promise<Presser | null> {
  const lineUserId = source.userId;
  if (!lineUserId) return null;
  const link = await findLineLink(tx, lineUserId);
  const member = link?.ownerType === 'user' ? await findPatientForUser(tx, patient.id, link.ownerId) : null;
  if (source.type === 'group') {
    const group = await findLineGroup(tx, source.groupId);
    if (group?.patientId !== patient.id) return null;
    // anyone in the care group acts as `group`; a caregiver of this patient keeps their own rights (BRD 4.5)
    const access = member ?? { patient, membership: { role: 'caregiver' as const, roles: ['group' as const] } };
    return { access, actor: { type: 'line', id: lineUserId, userId: member ? link?.ownerId ?? null : null, channel: 'line_group' } };
  }
  if (source.type !== 'user') return null;
  if (member && link) return { access: member, actor: { type: 'line', id: lineUserId, userId: link.ownerId, channel: 'line_private' } };
  if (link?.ownerType === 'patient' && link.ownerId === patient.id) {
    const access = { patient, membership: { role: 'patient' as const, roles: ['patient' as const] } };
    return { access, actor: { type: 'line', id: lineUserId, userId: null, channel: 'line_private' } };
  }
  return null;
}

const isCaregiver = (p: Presser) => p.access.membership.roles.includes('caregiver');

/** Carry out one action; refusals come back as AppError and are answered by `answerError`. */
async function act(deps: Deps, tx: Db, p: Presser, d: PostbackData): Promise<LineMessage[]> {
  const target = { access: p.access, actor: p.actor, date: d.d, round: d.r };
  const roles = p.access.membership.roles;
  const allowed = (ok: boolean) => { if (!ok) throw new AppError('FORBIDDEN'); };
  switch (d.a) {
    case 'confirm':
      allowed(canAny(roles, 'confirm'));
      await confirmRound(deps, tx, target);
      return [replies.done('กินแล้ว')];
    case 'snooze': {
      allowed(canAny(roles, 'snooze_caregiver') || canAny(roles, 'snooze_patient'));
      const round = await snoozeRound(deps, tx, target);
      const last = round.record?.snoozes.at(-1);
      return [replies.snoozed(last?.minutes ?? 0)];
    }
    case 'skip': {
      allowed(canAny(roles, 'skip'));
      const ctx = await loadContext(tx, p.access, d.d);
      return [replies.skipWhy(roundContext(deps, p.access.patient, ctx, d.d, d.r, deps.clock.now(), 'private'))];
    }
    case 'skip_reason':
      allowed(canAny(roles, 'skip') && d.s !== undefined);
      if (d.s) await skipRound(deps, tx, target, d.s);
      return [replies.done('ข้ามรอบนี้')];
    case 'claim_call': case 'claim_visit': {
      allowed(p.actor.channel === 'line_group' && canAny(roles, 'claim'));
      await claimRound(deps, tx, { ...target, actor: p.actor }, d.a === 'claim_visit' ? 'visit' : 'call');
      const name = p.actor.userId ? (await userNames(tx, [p.actor.userId])).get(p.actor.userId) : undefined;
      return [replies.claimed(name ?? 'สมาชิกในกลุ่ม', d.a === 'claim_visit')];
    }
    case 'group_confirm':
      allowed(p.actor.channel === 'line_group');
      if (isCaregiver(p)) await confirmRound(deps, tx, target);
      else await groupConfirmRound(deps, tx, { ...target, actor: p.actor });
      return [replies.done('ยืนยันว่ากินแล้ว')];
    case 'urgent_ack':
      allowed(canAny(roles, 'ack_urgent') && p.actor.userId !== null);
      if (p.actor.userId) await ackUrgent(deps, tx, p.access, p.actor.userId, roundId(d.d, d.r));
      return [replies.urgentAcked];
  }
}

function answerError(err: AppError, d: PostbackData): LineMessage[] {
  switch (err.code) {
    case 'ROUND_ALREADY_CLOSED': return [replies.closed];
    case 'CLAIMED_BY_SOMEONE_ELSE': return [replies.claimedByOther];
    case 'FORBIDDEN': return [d.a === 'group_confirm' ? replies.claimNeeded : replies.notAllowed];
    default: return [replies.failed(ERROR_INFO[err.code].message)];
  }
}

/**
 * A button press. Bad signatures are ignored (anyone can send a postback-looking event only through LINE, and
 * LINE signs the webhook, but button data can be copied between chats). Refusals are answered, not thrown,
 * and roll back through a savepoint.
 */
export async function onPostback(deps: Deps, tx: Db, source: LineSource, raw: string): Promise<LineMessage[]> {
  const check = decodePostback(deps.env.postbackKey, raw, deps.clock.now());
  if (!check.ok) return check.reason === 'expired' ? [replies.expired] : [];
  const d = check.data;
  const patient = await findPatient(tx, d.p);
  const presser = patient ? await presserOf(tx, source, patient) : null;
  if (!presser) {
    const linked = source.userId ? await findLineLink(tx, source.userId) : null;
    return [source.type === 'user' && !linked ? replies.notLinked : replies.notAllowed];
  }
  try {
    return await tx.transaction((sp) => act(deps, sp, presser, d));
  } catch (err) {
    if (err instanceof AppError) return answerError(err, d);
    throw err;
  }
}
