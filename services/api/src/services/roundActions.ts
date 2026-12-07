/**
 * Round actions from the app (FR-D2-2…5): confirm / backfill, snooze, skip. Each runs inside the
 * idempotency transaction with the round row locked, so two people acting at once are served in turn;
 * the loser gets the contract error, and ROUND_ALREADY_CLOSED carries the winner's record.
 */
import { roundId, type DateKey, type RoundKey, type RoundView as RoundViewDto, type SkipReason } from '@yajai/contract';
import {
  canAny, decideClaim, decideGroupConfirm, decideOutcome, decideSnooze, deviceOnline, type ClaimFact, type Decision, type RoundView,
} from '@yajai/domain';
import type { Db } from '../db/client';
import { appendAudit } from '../db/repositories/audit';
import type { PatientForUser } from '../db/repositories/patients';
import { deviceOfPatient } from '../db/repositories/devices';
import { appendSnooze, lockRoundRecord, roundRecordsBetween, setRoundClaim, setRoundOutcome, type RoundRecordRow } from '../db/repositories/rounds';
import { userNames } from '../db/repositories/users';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import type { CommandQueue } from './deviceCommands';
import { buildView, loadContext, medsOfRound, sentBetween, slotOfCycle, toDto } from './rounds';
import { roundRecordDto, userIdsOf } from './views';

interface Applied { row: RoundRecordRow; action: string; details: Record<string, unknown> }
type Apply = (view: RoundView, locked: RoundRecordRow, now: Date) => Promise<Applied>;

/**
 * Who acts: a signed-in user from the app, a LINE user from a button (with the app account the LINE is linked
 * to, if any), or the device reporting a dispense (BRD 4.1 channels).
 */
export type LineActor = { type: 'line'; id: string; userId: string | null; channel: 'line_private' | 'line_group' };
export type PersonActor = { type: 'user'; id: string } | LineActor;
export type RoundActor = PersonActor | { type: 'device'; id: string };
interface RoundTarget { access: PatientForUser; actor: RoundActor; date: DateKey; round: RoundKey }
interface PersonTarget extends RoundTarget { actor: PersonActor }

/** The record columns that say who acted and through which channel. */
const doneBy = (a: PersonActor) => ({
  byUserId: a.type === 'user' ? a.id : a.userId,
  byLineUserId: a.type === 'line' ? a.id : null,
  via: a.type === 'user' ? 'app' as const : a.channel,
});

/** Throw the refusal of a domain decision; a closed round answers with who closed it (FR-D2-5). */
async function refuse(tx: Db, decision: Decision<unknown>, locked: RoundRecordRow, now: Date): Promise<never> {
  if (decision.ok) throw new Error('refuse() called with an accepted decision');
  if (decision.code !== 'ROUND_ALREADY_CLOSED') throw new AppError(decision.code);
  const names = await userNames(tx, userIdsOf([locked]));
  throw new AppError(decision.code, { record: roundRecordDto(locked, names, now) });
}

async function onLockedRound(deps: Deps, tx: Db, t: RoundTarget, apply: Apply): Promise<RoundViewDto> {
  const now = deps.clock.now();
  const ctx = await loadContext(tx, t.access, t.date);
  if (medsOfRound(ctx, t.date, t.round).length === 0) throw new AppError('ROUND_HAS_NO_MEDS');
  const pid = t.access.patient.id;
  const locked = await lockRoundRecord(tx, pid, t.date, t.round);
  const { row, action, details } = await apply(buildView(ctx, now, t.date, t.round, locked), locked, now);
  await appendAudit(tx, {
    actorType: t.actor.type, actorId: t.actor.id, action, targetType: 'round', targetId: `${pid}/${roundId(t.date, t.round)}`, details, at: now,
  });
  const names = await userNames(tx, userIdsOf([row]));
  return toDto(ctx, buildView(ctx, now, t.date, t.round, row), now, row, names, await sentBetween(tx, t.access.patient, t.date, t.date));
}

/** "กินแล้ว (ลืมกด)" while alerting, or a backfill of a missed round within 24 hours (FR-D2-2, FR-D2-3). */
export const confirmRound = (deps: Deps, tx: Db, t: PersonTarget) => onLockedRound(deps, tx, t, async (view, locked, now) => {
  const decision = decideOutcome(view, 'confirm', now);
  if (!decision.ok) return refuse(tx, decision, locked, now);
  if (decision.value.backfill && !canAny(t.access.membership.roles, 'backfill')) throw new AppError('FORBIDDEN');
  const row = await setRoundOutcome(tx, t.access.patient.id, t.date, t.round, {
    outcome: decision.value.outcome, outcomeAt: now, ...doneBy(t.actor), skipReason: null,
  });
  return { row, action: decision.value.backfill ? 'round.backfill' : 'round.confirm', details: { from: locked.outcome, to: row.outcome } };
});

/** "ข้ามรอบนี้" with a reason, before or during the round (FR-D2-2, BRD Q5). */
export const skipRound = (deps: Deps, tx: Db, t: PersonTarget, reason: SkipReason) => onLockedRound(deps, tx, t, async (view, locked, now) => {
  const decision = decideOutcome(view, 'skip', now);
  if (!decision.ok) return refuse(tx, decision, locked, now);
  const row = await setRoundOutcome(tx, t.access.patient.id, t.date, t.round, {
    outcome: 'skipped', outcomeAt: now, ...doneBy(t.actor), skipReason: reason,
  });
  return { row, action: 'round.skip', details: { reason } };
});

/**
 * "เตือนอีก 15 นาที" (BRD 4.4). Someone who is both patient and caregiver of themselves snoozes with the
 * caregiver rule from the caregiver app (BRD Q14); the patient rule is for patient mode.
 */
export const snoozeRound = (deps: Deps, tx: Db, t: PersonTarget) => onLockedRound(deps, tx, t, async (view, locked, now) => {
  const role = canAny(t.access.membership.roles, 'snooze_caregiver') ? 'caregiver' : 'patient';
  const decision = decideSnooze(view, role, now);
  if (!decision.ok) return refuse(tx, decision, locked, now);
  const row = await appendSnooze(tx, t.access.patient.id, t.date, t.round, {
    role, minutes: decision.value.minutes, at: now.toISOString(), byUserId: doneBy(t.actor).byUserId, byLineUserId: doneBy(t.actor).byLineUserId,
  });
  return { row, action: 'round.snooze', details: { role, minutes: decision.value.minutes } };
});

const claimOf = (row: RoundRecordRow): ClaimFact | null =>
  (row.claimedByLineUserId && row.claimedAt ? { lineUserId: row.claimedByLineUserId, at: row.claimedAt } : null);

interface GroupTarget extends RoundTarget { actor: LineActor }

/** "ฉันจะโทรถาม" / "ฉันไปดูให้" in the care group: the first press takes the round for 30 minutes (BRD 4.5). */
export const claimRound = (deps: Deps, tx: Db, t: GroupTarget, how: 'call' | 'visit') => onLockedRound(deps, tx, t, async (view, locked, now) => {
  const decision = decideClaim(view, claimOf(locked), t.actor.id, now);
  if (!decision.ok) return refuse(tx, decision, locked, now);
  const row = await setRoundClaim(tx, t.access.patient.id, t.date, t.round, t.actor.id, now);
  return { row, action: 'round.claim', details: { how } };
});

/** "ยืนยันว่ากินแล้ว" in the group: only the active claimant (BRD 4.5); caregivers use `confirmRound`. */
export const groupConfirmRound = (deps: Deps, tx: Db, t: GroupTarget) => onLockedRound(deps, tx, t, async (view, locked, now) => {
  const decision = decideGroupConfirm(view, claimOf(locked), t.actor.id, now);
  if (!decision.ok) return refuse(tx, decision, locked, now);
  const row = await setRoundOutcome(tx, t.access.patient.id, t.date, t.round, {
    outcome: 'confirmed', outcomeAt: now, ...doneBy(t.actor), skipReason: null,
  });
  return { row, action: 'round.confirm', details: { from: locked.outcome, to: row.outcome, claim: true } };
});

/**
 * "รับยา" in patient mode (FR-P-1, FR-P-2): the device is told to dispense. Nothing is recorded yet; the outcome
 * comes with the device's `dispensed` event, so the record always says when the pills really left the tray.
 */
export async function requestTake(deps: Deps, tx: Db, q: CommandQueue, t: PersonTarget & { actor: { type: 'user'; id: string } }): Promise<RoundViewDto> {
  const now = deps.clock.now();
  const ctx = await loadContext(tx, t.access, t.date);
  if (medsOfRound(ctx, t.date, t.round).length === 0) throw new AppError('ROUND_HAS_NO_MEDS');
  const pid = t.access.patient.id;
  const [row] = (await roundRecordsBetween(tx, [pid], t.date, t.date)).filter((r) => r.round === t.round);
  const decision = decideOutcome(buildView(ctx, now, t.date, t.round, row), 'take', now);
  if (!decision.ok) throw new AppError(decision.code);
  if (slotOfCycle(ctx.cycle, t.date, t.round) === null) throw new AppError('ROUND_NOT_IN_TRAY');
  const device = await deviceOfPatient(tx, pid);
  if (!device) throw new AppError('DEVICE_NOT_PAIRED');
  if (!deviceOnline(device.lastSeenAt, now)) throw new AppError('DEVICE_OFFLINE');
  await q.send(tx, device.id, 'dispense', { date: t.date, round: t.round });
  await appendAudit(tx, {
    actorType: 'user', actorId: t.actor.id, action: 'round.take_requested', targetType: 'round', targetId: `${pid}/${roundId(t.date, t.round)}`,
    details: { device: device.id }, at: now,
  });
  const names = await userNames(tx, row ? userIdsOf([row]) : []);
  return toDto(ctx, buildView(ctx, now, t.date, t.round, row), now, row, names, await sentBetween(tx, t.access.patient, t.date, t.date));
}

/**
 * The device dispensed a round's pills (event `dispensed`). The device is the truth about the dispense and
 * its time; the server is the truth about the outcome: a round the server already closed is not changed,
 * and the refusal is returned so the caller can record it (BRD 10). `missedBefore` says the refused round
 * had been closed as missed, which is when a caregiver should hear of the late dispense (BRD Q19).
 */
export async function takeByDevice(
  deps: Deps, tx: Db, t: RoundTarget & { actor: { type: 'device'; id: string } }, takenAt: Date,
): Promise<{ decision: Decision<unknown>; missedBefore: boolean }> {
  let decision: Decision<unknown> = { ok: true, value: null };
  let missedBefore = false;
  await onLockedRound(deps, tx, t, async (view, locked) => {
    const d = decideOutcome(view, 'take', takenAt);
    decision = d;
    missedBefore = view.state === 'missed';
    if (!d.ok) return { row: locked, action: 'device.dispensed_refused', details: { code: d.code, at: takenAt.toISOString() } };
    const row = await setRoundOutcome(tx, t.access.patient.id, t.date, t.round, {
      outcome: d.value.outcome, outcomeAt: takenAt, byUserId: null, byLineUserId: null, via: 'device', skipReason: null,
    });
    return { row, action: 'round.take', details: { to: row.outcome } };
  });
  return { decision, missedBefore };
}
