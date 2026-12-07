/** Round reads and actions: everything is decided by `@yajai/domain`, this file only loads and stores. */
import {
  ROUND_KEYS, roundId, type DateKey, type EscalationSettings, type RoundKey, type RoundView as RoundViewDto,
  type TodayResponse, type Urgent,
} from '@yajai/contract';
import {
  addDays, canAny, dateKey, dayStart, decideOutcome, escalationSteps, medsAt, pillsForRound, roundStart, urgentCandidate,
  viewRound, type RoundView,
} from '@yajai/domain';
import type { Db } from '../db/client';
import {
  getEscalationSettings, medicationsSince, scheduleOf, type MedicationRow, type PatientForUser,
} from '../db/repositories/patients';
import { appendAudit } from '../db/repositories/audit';
import { lockRoundRecord, roundRecordsBetween, setRoundOutcome, type RoundRecordRow } from '../db/repositories/rounds';
import { userNames } from '../db/repositories/users';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { factsOf, patientDto, roundRecordDto, roundViewDto, userIdsOf } from './views';

/** Days of history scanned for a missed streak (skipped rounds do not break it, BRD 4.6). */
const URGENT_LOOKBACK_DAYS = 7;

interface PatientContext {
  access: PatientForUser;
  meds: MedicationRow[];
  settings: EscalationSettings;
}

/** Load what the rules need for rounds on or after `fromDate`. */
async function loadContext(db: Db, access: PatientForUser, fromDate: DateKey): Promise<PatientContext> {
  const [meds, settings] = await Promise.all([
    medicationsSince(db, [access.patient.id], dayStart(fromDate)),
    getEscalationSettings(db, access.patient.id),
  ]);
  return { access, meds, settings };
}

/** Medications that count for one round: those in effect at its start (BRD 4.1). */
const medsOfRound = (ctx: PatientContext, date: DateKey, round: RoundKey) =>
  medsAt(ctx.meds, roundStart(date, scheduleOf(ctx.access.patient), round)).filter((m) => m.rounds.includes(round));

/** Rounds of a day that have meds; the others have no state at all. */
const roundsOn = (ctx: PatientContext, date: DateKey) => ROUND_KEYS.filter((r) => medsOfRound(ctx, date, r).length > 0);

const recordKey = (date: DateKey, round: RoundKey) => `${date}|${round}`;

function buildView(ctx: PatientContext, now: Date, date: DateKey, round: RoundKey, row?: RoundRecordRow): RoundView {
  return viewRound(now, date, scheduleOf(ctx.access.patient), round, ctx.settings, factsOf(row));
}

function toDto(ctx: PatientContext, v: RoundView, now: Date, row: RoundRecordRow | undefined, names: ReadonlyMap<string, string>): RoundViewDto {
  const steps = escalationSteps(v.date, scheduleOf(ctx.access.patient), v.round, ctx.settings, v.facts.snoozes);
  return roundViewDto(v, steps, now, {
    pills: pillsForRound(medsOfRound(ctx, v.date, v.round), v.round),
    // the refill cycle (and so the slot number) arrives with refill mode (BRD phase 3)
    slot: null,
    record: row ? roundRecordDto(row, names, now) : null,
  });
}

/** Urgent alert derived from the last 7 days (BRD 4.6); acknowledging it arrives with the urgent screen. */
function urgentFrom(ctx: PatientContext, now: Date, rows: Map<string, RoundRecordRow>): Urgent | null {
  const today = dateKey(now);
  const closed: { id: string; view: RoundView }[] = [];
  for (let d = -URGENT_LOOKBACK_DAYS; d <= 0; d++) {
    const date = addDays(today, d);
    for (const r of roundsOn(ctx, date)) {
      const v = buildView(ctx, now, date, r, rows.get(recordKey(date, r)));
      if (v.state !== 'upcoming' && v.state !== 'alerting') closed.push({ id: roundId(date, r), view: v });
    }
  }
  closed.sort((a, b) => a.view.closeAt.getTime() - b.view.closeAt.getTime());
  const c = urgentCandidate(closed.map((x) => ({ id: x.id, state: x.view.state })));
  if (!c) return null;
  const views = c.rounds.map((r) => closed.find((x) => x.id === r.id)?.view).filter((v): v is RoundView => v !== undefined);
  const last = views[views.length - 1];
  return {
    lastMissedRound: c.lastMissedRound,
    rounds: views.map((v) => ({ date: v.date, round: v.round, start: v.start.toISOString() })),
    raisedAt: (last ?? views[0]).closeAt.toISOString(),
    notified: [],
  };
}

/** GET /patients/:id/today: everything the overview needs for one patient (FR-D1-1…4). */
export async function today(deps: Deps, access: PatientForUser): Promise<TodayResponse> {
  const db = deps.database.db;
  const now = deps.clock.now();
  const date = dateKey(now);
  const ctx = await loadContext(db, access, addDays(date, -URGENT_LOOKBACK_DAYS));
  const rows = await roundRecordsBetween(db, [access.patient.id], addDays(date, -URGENT_LOOKBACK_DAYS), date);
  const byKey = new Map(rows.map((r) => [recordKey(r.date, r.round), r]));
  const names = await userNames(db, userIdsOf(rows));
  const rounds = roundsOn(ctx, date).map((r) => {
    const row = byKey.get(recordKey(date, r));
    return toDto(ctx, buildView(ctx, now, date, r, row), now, row, names);
  });
  return {
    patient: patientDto(access.patient, access.membership, deps.cipher),
    date,
    serverTime: now.toISOString(),
    rounds,
    urgent: urgentFrom(ctx, now, byKey),
    device: null,
    stock: null,
  };
}

/** GET /patients/:id/rounds/:date/:round (FR-D2-1, FR-D2-3). */
export async function roundDetail(deps: Deps, access: PatientForUser, date: DateKey, round: RoundKey): Promise<RoundViewDto> {
  const db = deps.database.db;
  const now = deps.clock.now();
  const ctx = await loadContext(db, access, date);
  if (medsOfRound(ctx, date, round).length === 0) throw new AppError('ROUND_HAS_NO_MEDS');
  const [row] = (await roundRecordsBetween(db, [access.patient.id], date, date)).filter((r) => r.round === round);
  const names = await userNames(db, row ? userIdsOf([row]) : []);
  return toDto(ctx, buildView(ctx, now, date, round, row), now, row, names);
}

/**
 * POST .../confirm: a caregiver records "กินแล้ว (ลืมกด)" (FR-D2-2), or backfills a missed round within
 * 24 hours (FR-D2-3). Runs inside the idempotency transaction with the round row locked, so two people
 * confirming at once get one success and one ROUND_ALREADY_CLOSED with the winner's record (FR-D2-5).
 */
export async function confirmRound(
  deps: Deps, tx: Db, access: PatientForUser, userId: string, date: DateKey, round: RoundKey,
): Promise<RoundViewDto> {
  const now = deps.clock.now();
  const ctx = await loadContext(tx, access, date);
  if (medsOfRound(ctx, date, round).length === 0) throw new AppError('ROUND_HAS_NO_MEDS');
  const pid = access.patient.id;
  const locked = await lockRoundRecord(tx, pid, date, round);
  const decision = decideOutcome(buildView(ctx, now, date, round, locked), 'confirm', now);
  if (!decision.ok) {
    const names = await userNames(tx, userIdsOf([locked]));
    throw new AppError(decision.code, decision.code === 'ROUND_ALREADY_CLOSED' ? { record: roundRecordDto(locked, names, now) } : {});
  }
  if (decision.value.backfill && !canAny(access.membership.roles, 'backfill')) throw new AppError('FORBIDDEN');
  const saved = await setRoundOutcome(tx, pid, date, round, {
    outcome: decision.value.outcome, outcomeAt: now, byUserId: userId, byLineUserId: null, via: 'app', skipReason: null,
  });
  await appendAudit(tx, {
    actorType: 'user', actorId: userId, action: decision.value.backfill ? 'round.backfill' : 'round.confirm',
    targetType: 'round', targetId: `${pid}/${roundId(date, round)}`, details: { from: locked.outcome, to: saved.outcome }, at: now,
  });
  const names = await userNames(tx, userIdsOf([saved]));
  return toDto(ctx, buildView(ctx, now, date, round, saved), now, saved, names);
}
