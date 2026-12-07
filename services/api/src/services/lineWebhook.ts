/**
 * LINE webhook events (FR-LINE-2…7): link codes typed in a chat or group, follow/unfollow, join/leave, and
 * button presses (in `linePostback.ts`). Runs after the webhook answered 200; each event has its own
 * transaction, and the reply is sent after it commits.
 */
import { LineEventSchema, type LineEvent, type LineSource } from '@yajai/contract';
import { can } from '@yajai/domain';
import type { Db } from '../db/client';
import { appendAudit } from '../db/repositories/audit';
import {
  deleteLineGroup, deleteLineLink, findLineGroup, lockLiveCode, markCodeUsed, setPatientGroup, upsertLineLink, type LinkCodeRow,
} from '../db/repositories/line';
import { failPendingTo } from '../db/repositories/notifications';
import { findPatient, findPatientForUser } from '../db/repositories/patients';
import { userNames } from '../db/repositories/users';
import type { Deps } from '../deps';
import { replies } from '../notify/messages';
import type { LineMessage } from '../notify/notifier';
import { lineAddress } from '../worker/recipients';
import { hashLinkCode } from './lineLinks';
import { onPostback } from './linePostback';

export interface WebhookLog { warn: (o: object, msg: string) => void; error: (o: object, msg: string) => void }

const PRIVATE_CODE = /^(?:ผูก\s*)?(\d{6})$/;
const GROUP_CODE = /^ผูก\s*(\d{6})$/;

/** Take a live code of this purpose, or null. A code of the other purpose is left unused. */
async function takeCode(tx: Db, code: string, purpose: LinkCodeRow['purpose'], now: Date): Promise<LinkCodeRow | null> {
  const row = await lockLiveCode(tx, hashLinkCode(code), now);
  if (!row || row.purpose !== purpose) return null;
  await markCodeUsed(tx, row.id, now);
  return row;
}

/** A patient code still needs its issuer to be a caregiver of that patient when it is used. */
async function issuerMayLink(tx: Db, row: LinkCodeRow & { patientId: string }): Promise<boolean> {
  const access = await findPatientForUser(tx, row.patientId, row.userId);
  return access !== null && access.membership.roles.some((r) => can(r, 'edit_settings'));
}

/** A code typed in a private chat links that LINE to the issuer, or to the patient (FR-LINE-2). */
async function linkPrivate(deps: Deps, tx: Db, lineUserId: string, code: string): Promise<LineMessage> {
  const now = deps.clock.now();
  const row = await takeCode(tx, code, 'private', now);
  if (!row) return replies.badCode;
  let name: string | undefined;
  if (row.patientId) {
    const patient = await findPatient(tx, row.patientId);
    if (!patient || !(await issuerMayLink(tx, { ...row, patientId: row.patientId }))) return replies.badCode;
    await upsertLineLink(tx, { ownerType: 'patient', ownerId: patient.id, lineUserId, at: now });
    name = patient.displayName;
  } else {
    await upsertLineLink(tx, { ownerType: 'user', ownerId: row.userId, lineUserId, at: now });
    name = (await userNames(tx, [row.userId])).get(row.userId);
  }
  await appendAudit(tx, {
    actorType: 'line', actorId: lineUserId, action: 'line.link', targetType: row.patientId ? 'patient' : 'user',
    targetId: row.patientId ?? row.userId, details: {}, at: now,
  });
  return replies.linkedPrivate(name ?? '');
}

/** `ผูก 482913` in a group makes it the patient's care group; a group cares for one patient (FR-LINE-3). */
async function linkGroup(deps: Deps, tx: Db, lineGroupId: string, code: string, by: string | null): Promise<LineMessage> {
  const now = deps.clock.now();
  const row = await takeCode(tx, code, 'group', now);
  if (!row?.patientId) return replies.badCode;
  const patientId = row.patientId;
  const existing = await findLineGroup(tx, lineGroupId);
  if (existing && existing.patientId !== patientId) return replies.groupLinkedElsewhere;
  const patient = await findPatient(tx, patientId);
  if (!patient || !(await issuerMayLink(tx, { ...row, patientId }))) return replies.badCode;
  await setPatientGroup(tx, { patientId, lineGroupId, name: null, at: now });
  await appendAudit(tx, {
    actorType: 'line', actorId: by, action: 'line.group_link', targetType: 'patient', targetId: patientId, details: {}, at: now,
  });
  return replies.linkedGroup(patient.displayName);
}

async function onText(deps: Deps, tx: Db, source: LineSource, text: string): Promise<LineMessage | null> {
  const t = text.trim();
  if (source.type === 'user') {
    const m = PRIVATE_CODE.exec(t);
    return m?.[1] ? linkPrivate(deps, tx, source.userId, m[1]) : null;
  }
  if (source.type === 'group') {
    const m = GROUP_CODE.exec(t);
    return m?.[1] ? linkGroup(deps, tx, source.groupId, m[1], source.userId ?? null) : null;
  }
  return null;
}

/** Blocked or removed: forget the link and stop what was queued for it; the app shows "ยังไม่ได้เชื่อม" (FR-LINE-7). */
async function forget(deps: Deps, tx: Db, source: LineSource): Promise<void> {
  const now = deps.clock.now();
  if (source.type === 'user') {
    await deleteLineLink(tx, source.userId);
    await failPendingTo(tx, [lineAddress(source.userId)], 'unfollowed');
    await appendAudit(tx, { actorType: 'line', actorId: source.userId, action: 'line.unfollow', targetType: 'line', targetId: source.userId, details: {}, at: now });
  } else if (source.type === 'group') {
    const group = await findLineGroup(tx, source.groupId);
    if (!group) return;
    await deleteLineGroup(tx, source.groupId);
    await failPendingTo(tx, [lineAddress(source.groupId)], 'left group');
    await appendAudit(tx, { actorType: 'line', actorId: null, action: 'line.group_left', targetType: 'patient', targetId: group.patientId, details: {}, at: now });
  }
}

/** Work out the reply to one event, inside its transaction. */
async function decide(deps: Deps, tx: Db, e: LineEvent): Promise<LineMessage[]> {
  const source = e.source;
  if (!source) return [];
  switch (e.type) {
    case 'follow': return [replies.welcome];
    case 'join': return [replies.joinGroup];
    case 'unfollow': case 'leave': await forget(deps, tx, source); return [];
    case 'message': {
      const text = e.message?.type === 'text' ? e.message.text : undefined;
      const answer = text ? await onText(deps, tx, source, text) : null;
      return answer ? [answer] : [];
    }
    case 'postback': return e.postback ? onPostback(deps, tx, source, e.postback.data) : [];
    default: return [];
  }
}

/** Handle every event of one webhook call, one by one; a failing event is logged and the rest go on. */
export async function handleLineEvents(deps: Deps, events: readonly unknown[], log: WebhookLog): Promise<void> {
  for (const raw of events) {
    const parsed = LineEventSchema.safeParse(raw);
    if (!parsed.success) {
      log.warn({ issues: parsed.error.issues.slice(0, 3) }, 'LINE event ignored: unexpected shape');
      continue;
    }
    const e = parsed.data;
    try {
      const messages = await deps.database.db.transaction((tx) => decide(deps, tx, e));
      if (messages.length === 0 || !e.replyToken) continue;
      const sent = await deps.notifier.replyLine(e.replyToken, messages);
      if (!sent.ok) log.warn({ event: e.type, error: sent.error }, 'LINE reply not sent');
    } catch (err) {
      log.error({ err, event: e.type }, 'LINE event failed');
    }
  }
}
