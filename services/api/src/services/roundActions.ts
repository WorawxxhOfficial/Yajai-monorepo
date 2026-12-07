/**
 * Round actions from the app (FR-D2-2…5): confirm / backfill, snooze, skip. Each runs inside the
 * idempotency transaction with the round row locked, so two people acting at once are served in turn;
 * the loser gets the contract error, and ROUND_ALREADY_CLOSED carries the winner's record.
 */
import { roundId, type DateKey, type RoundKey, type RoundView as RoundViewDto, type SkipReason } from '@yajai/contract';
import { canAny, decideOutcome, decideSnooze, type Decision, type RoundView } from '@yajai/domain';
import type { Db } from '../db/client';
import { appendAudit } from '../db/repositories/audit';
import type { PatientForUser } from '../db/repositories/patients';
import { appendSnooze, lockRoundRecord, setRoundOutcome, type RoundRecordRow } from '../db/repositories/rounds';
import { userNames } from '../db/repositories/users';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { buildView, loadContext, medsOfRound, toDto } from './rounds';
import { roundRecordDto, userIdsOf } from './views';

interface Applied { row: RoundRecordRow; action: string; details: Record<string, unknown> }
type Apply = (view: RoundView, locked: RoundRecordRow, now: Date) => Promise<Applied>;

/** Who acts: a signed-in user from the app, or the device reporting a dispense (BRD 4.1 channel `device`). */
export type RoundActor = { type: 'user'; id: string } | { type: 'device'; id: string };
interface RoundTarget { access: PatientForUser; actor: RoundActor; date: DateKey; round: RoundKey }
interface UserTarget extends RoundTarget { actor: { type: 'user'; id: string } }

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
  return toDto(ctx, buildView(ctx, now, t.date, t.round, row), now, row, names);
}

/** "กินแล้ว (ลืมกด)" while alerting, or a backfill of a missed round within 24 hours (FR-D2-2, FR-D2-3). */
export const confirmRound = (deps: Deps, tx: Db, t: UserTarget) => onLockedRound(deps, tx, t, async (view, locked, now) => {
  const decision = decideOutcome(view, 'confirm', now);
  if (!decision.ok) return refuse(tx, decision, locked, now);
  if (decision.value.backfill && !canAny(t.access.membership.roles, 'backfill')) throw new AppError('FORBIDDEN');
  const row = await setRoundOutcome(tx, t.access.patient.id, t.date, t.round, {
    outcome: decision.value.outcome, outcomeAt: now, byUserId: t.actor.id, byLineUserId: null, via: 'app', skipReason: null,
  });
  return { row, action: decision.value.backfill ? 'round.backfill' : 'round.confirm', details: { from: locked.outcome, to: row.outcome } };
});

/** "ข้ามรอบนี้" with a reason, before or during the round (FR-D2-2, BRD Q5). */
export const skipRound = (deps: Deps, tx: Db, t: UserTarget, reason: SkipReason) => onLockedRound(deps, tx, t, async (view, locked, now) => {
  const decision = decideOutcome(view, 'skip', now);
  if (!decision.ok) return refuse(tx, decision, locked, now);
  const row = await setRoundOutcome(tx, t.access.patient.id, t.date, t.round, {
    outcome: 'skipped', outcomeAt: now, byUserId: t.actor.id, byLineUserId: null, via: 'app', skipReason: reason,
  });
  return { row, action: 'round.skip', details: { reason } };
});

/**
 * "เตือนอีก 15 นาที" (BRD 4.4). Someone who is both patient and caregiver of themselves snoozes with the
 * caregiver rule from the caregiver app (BRD Q14); the patient rule is for patient mode.
 */
export const snoozeRound = (deps: Deps, tx: Db, t: UserTarget) => onLockedRound(deps, tx, t, async (view, locked, now) => {
  const role = canAny(t.access.membership.roles, 'snooze_caregiver') ? 'caregiver' : 'patient';
  const decision = decideSnooze(view, role, now);
  if (!decision.ok) return refuse(tx, decision, locked, now);
  const row = await appendSnooze(tx, t.access.patient.id, t.date, t.round, {
    role, minutes: decision.value.minutes, at: now.toISOString(), byUserId: t.actor.id, byLineUserId: null,
  });
  return { row, action: 'round.snooze', details: { role, minutes: decision.value.minutes } };
});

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
