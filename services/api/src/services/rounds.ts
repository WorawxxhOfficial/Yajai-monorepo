/** Round reads and actions: everything is decided by `@yajai/domain`, this file only loads and stores. */
import {
  ROUND_KEYS, roundId, type DateKey, type EscalationSettings, type RoundKey, type RoundView as RoundViewDto,
  type TodayResponse, type Urgent,
} from '@yajai/contract';
import {
  addDays, dateKey, dayStart, escalationSteps, isLowStock, medsAt, pillsForRound, refillDueDate, remainingRounds, roundStart,
  scheduleOn, slotOfRound, urgentCandidate,
  viewRound, type RoundView, type ScheduleVersion,
} from '@yajai/domain';
import type { Db } from '../db/client';
import { groupOfPatient } from '../db/repositories/line';
import { notificationsBetween } from '../db/repositories/notifications';
import {
  getEscalationSettings, medicationsSince, scheduleVersions, type MedicationRow, type PatientForUser, type PatientRow,
} from '../db/repositories/patients';
import { roundRecordsBetween, type RoundRecordRow } from '../db/repositories/rounds';
import { currentCycle, type RefillRow } from '../db/repositories/refills';
import { findUrgentAlert } from '../db/repositories/urgent';
import { userNames } from '../db/repositories/users';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { patientView } from './patients';
import { factsOf, groupLabel, roundRecordDto, roundViewDto, stepNotificationDto, userIdsOf, userIdsOfSent, type StepNotification } from './views';

/** Days of history scanned for a missed streak (skipped rounds do not break it, BRD 4.6). */
const URGENT_LOOKBACK_DAYS = 7;

export interface PatientContext {
  access: PatientForUser;
  meds: MedicationRow[];
  settings: EscalationSettings;
  schedules: ScheduleVersion[];
  /** the refill cycle the device holds, null before the first refill */
  cycle: RefillRow | null;
}

/** Load what the rules need for rounds on or after `fromDate`. */
export async function loadContext(db: Db, access: PatientForUser, fromDate: DateKey): Promise<PatientContext> {
  const [meds, settings, schedules, cycle] = await Promise.all([
    medicationsSince(db, [access.patient.id], dayStart(fromDate)),
    getEscalationSettings(db, access.patient.id),
    scheduleVersions(db, access.patient.id),
    currentCycle(db, access.patient.id),
  ]);
  return { access, meds, settings, schedules, cycle };
}

/** Medications that count for one round: those in effect at its start (BRD 4.1). */
export const medsOfRound = (ctx: PatientContext, date: DateKey, round: RoundKey) =>
  medsAt(ctx.meds, roundStart(date, scheduleOn(ctx.schedules, date), round)).filter((m) => m.rounds.includes(round));

/** Rounds of a day that have meds; the others have no state at all. */
export const roundsOn = (ctx: PatientContext, date: DateKey) => ROUND_KEYS.filter((r) => medsOfRound(ctx, date, r).length > 0);

/** The slot that holds a round's pills in the current cycle, or null when it is outside the cycle or empty. */
export function slotOfCycle(cycle: RefillRow | null, date: DateKey, round: RoundKey): number | null {
  if (!cycle) return null;
  const slot = slotOfRound(cycle.startDate, date, round);
  return slot !== null && cycle.plan.includes(slot) ? slot : null;
}

/** Rounds left in the dish and when to refill (BRD 4.8); null before the first refill. */
export function stockOf(ctx: PatientContext, now: Date): TodayResponse['stock'] {
  const c = ctx.cycle;
  if (!c) return null;
  const left = remainingRounds(c.plan, c.startDate, scheduleOn(ctx.schedules, dateKey(now)), now);
  return { remainingRounds: left, low: isLowStock(left, ctx.settings.lowStockRounds), refillDueDate: refillDueDate(c.plan, c.startDate) };
}

export const recordKey = (date: DateKey, round: RoundKey) => `${date}|${round}`;

export function buildView(ctx: PatientContext, now: Date, date: DateKey, round: RoundKey, row?: RoundRecordRow): RoundView {
  return viewRound(now, date, scheduleOn(ctx.schedules, date), round, ctx.settings, factsOf(row));
}

export function toDto(
  ctx: PatientContext, v: RoundView, now: Date, row: RoundRecordRow | undefined, names: ReadonlyMap<string, string>,
  sent: SentByRound = new Map(),
): RoundViewDto {
  const steps = escalationSteps(v.date, scheduleOn(ctx.schedules, v.date), v.round, ctx.settings, v.facts.snoozes);
  return roundViewDto(v, steps, now, {
    pills: pillsForRound(medsOfRound(ctx, v.date, v.round), v.round),
    slot: slotOfCycle(ctx.cycle, v.date, v.round),
    record: row ? roundRecordDto(row, names, now) : null,
    sent: sent.get(recordKey(v.date, v.round)) ?? [],
  });
}

/** Messages written for a patient's rounds, by round (FR-D2-1, FR-LINE-8 shows failed ones). */
export type SentByRound = ReadonlyMap<string, StepNotification[]>;

export async function sentBetween(db: Db, patient: PatientRow, from: DateKey, to: DateKey): Promise<SentByRound> {
  const rows = await notificationsBetween(db, patient.id, from, to);
  if (rows.length === 0) return new Map();
  const [users, group] = await Promise.all([userNames(db, userIdsOfSent(rows)), groupOfPatient(db, patient.id)]);
  const names = { users, patient: patient.displayName, group: groupLabel(group) ?? 'กลุ่ม LINE' };
  const out = new Map<string, StepNotification[]>();
  for (const n of rows) {
    const key = recordKey(n.date, n.round);
    out.set(key, [...(out.get(key) ?? []), stepNotificationDto(n, names)]);
  }
  return out;
}

/** Urgent alert derived from the last 7 days of rounds (BRD 4.6). */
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

/** The urgent alert in force now: a missed streak that nobody has acknowledged (BRD 4.6, FR-D3). */
export async function findUrgent(db: Db, access: PatientForUser, now: Date): Promise<Urgent | null> {
  const from = addDays(dateKey(now), -URGENT_LOOKBACK_DAYS);
  const ctx = await loadContext(db, access, from);
  const rows = await roundRecordsBetween(db, [access.patient.id], from, dateKey(now));
  const urgent = urgentFrom(ctx, now, new Map(rows.map((r) => [recordKey(r.date, r.round), r])));
  if (!urgent) return null;
  const alert = await findUrgentAlert(db, access.patient.id, urgent.lastMissedRound);
  return alert?.ackedAt ? null : urgent;
}

/** GET /patients/:id/today: everything the overview needs for one patient (FR-D1-1…4). */
export async function today(deps: Deps, access: PatientForUser): Promise<TodayResponse> {
  const db = deps.database.db;
  const now = deps.clock.now();
  const date = dateKey(now);
  const ctx = await loadContext(db, access, date);
  const rows = await roundRecordsBetween(db, [access.patient.id], date, date);
  const byKey = new Map(rows.map((r) => [recordKey(r.date, r.round), r]));
  const names = await userNames(db, userIdsOf(rows));
  const sent = await sentBetween(db, access.patient, date, date);
  const rounds = roundsOn(ctx, date).map((r) => {
    const row = byKey.get(recordKey(date, r));
    return toDto(ctx, buildView(ctx, now, date, r, row), now, row, names, sent);
  });
  const urgent = await findUrgent(db, access, now);
  const patient = await patientView(deps, access);
  return {
    patient,
    date,
    serverTime: now.toISOString(),
    rounds,
    urgent: urgent ? await withNotified(db, access.patient, urgent) : null,
    device: patient.device,
    stock: stockOf(ctx, now),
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
  return toDto(ctx, buildView(ctx, now, date, round, row), now, row, names, await sentBetween(db, access.patient, date, date));
}

/** "แจ้งไปที่": everyone the urgent messages of this streak reached (FR-D3-1). */
async function withNotified(db: Db, patient: PatientRow, urgent: Urgent): Promise<Urgent> {
  const last = urgent.rounds[urgent.rounds.length - 1];
  if (!last) return urgent;
  const sent = (await sentBetween(db, patient, last.date, last.date)).get(recordKey(last.date, last.round)) ?? [];
  const names = sent.filter((n) => n.step.startsWith('urgent') && n.status !== 'failed').map((n) => n.recipientName).filter(Boolean);
  return { ...urgent, notified: [...new Set(names)] };
}
