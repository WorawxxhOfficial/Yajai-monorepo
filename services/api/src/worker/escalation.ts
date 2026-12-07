/**
 * The planner: for one patient, decide which messages are due now and write them as notification rows
 * (BRD 4.3, 4.6). It never sends; the sender does. Everything runs in one transaction under the patient's
 * worker lock, and every row is unique per (patient, date, round, step, recipient), so a tick that runs twice
 * or a restart in the middle of a round writes nothing new (rule 7).
 */
import { roundId, type DateKey, type RoundKey } from '@yajai/contract';
import {
  addDays, dateKey, decideOutcome, dueSteps, escalationSteps, minutesBetween, scheduleOn, shouldNotifyGroupOnTaken,
  stepsToSend, takenNoteDue, urgentRenotifyDue, urgentToGroup, type RoundView,
} from '@yajai/domain';
import type { Db } from '../db/client';
import { appendAudit } from '../db/repositories/audit';
import { insertNotifications, notificationsBetween, type NewNotification, type NotificationRow } from '../db/repositories/notifications';
import { tryLockPatientWork, type PatientRow } from '../db/repositories/patients';
import { lockRoundRecord, roundRecordsBetween, setRoundOutcome, type RoundRecordRow } from '../db/repositories/rounds';
import { bumpUrgentRenotify, raiseUrgentAlert } from '../db/repositories/urgent';
import { userNames } from '../db/repositories/users';
import type { Deps } from '../deps';
import { groupClosed, groupTaken, pushPayload, urgentCaregiver, urgentGroup } from '../notify/messages';
import { buildView, findUrgent, loadContext, recordKey, roundsOn, type PatientContext } from '../services/rounds';
import { roundContext, rowsFor, stepRows } from './outgoing';
import { recipientsOf, type Recipients } from './recipients';

/** The patient seen by the worker: it acts for the system, not for a member. */
const systemAccess = (patient: PatientRow) => ({ patient, membership: { role: 'caregiver' as const, roles: [] } });

interface Plan {
  deps: Deps;
  tx: Db;
  patient: PatientRow;
  ctx: PatientContext;
  now: Date;
  written: NotificationRow[];
  recipients: () => Promise<Recipients>;
  rows: NewNotification[];
}

const writtenFor = (p: Plan, date: DateKey, round: RoundKey) => p.written.filter((n) => n.date === date && n.round === round);

/** Write the newest due ladder step for each recipient kind (BRD 4.3, Q23). */
async function remind(p: Plan, v: RoundView): Promise<void> {
  const steps = escalationSteps(v.date, scheduleOn(p.ctx.schedules, v.date), v.round, p.ctx.settings, v.facts.snoozes);
  const written = writtenFor(p, v.date, v.round);
  const toSend = stepsToSend(dueSteps(v, steps, p.now), new Set(written.map((n) => n.step)));
  if (toSend.length === 0) return;
  const recipients = await p.recipients();
  const priv = roundContext(p.deps, p.patient, p.ctx, v.date, v.round, p.now, 'private');
  const group = roundContext(p.deps, p.patient, p.ctx, v.date, v.round, p.now, 'group');
  for (const st of toSend) {
    if (st.kind === 'close') continue;
    const minutesLate = Math.max(0, minutesBetween(v.start, st.at));
    p.rows.push(...stepRows(p.patient.id, { step: st.kind, minutesLate, priv, group }, recipients, written, p.now));
  }
}

/** `close`: a round that reached its close time with no outcome becomes `missed`, by the system (BRD 4.3). */
async function closeRound(p: Plan, v: RoundView): Promise<RoundRecordRow | null> {
  const locked = await lockRoundRecord(p.tx, p.patient.id, v.date, v.round);
  const view = buildView(p.ctx, p.now, v.date, v.round, locked);
  const decision = decideOutcome(view, 'close', p.now);
  if (!decision.ok) return null;
  const row = await setRoundOutcome(p.tx, p.patient.id, v.date, v.round, {
    outcome: decision.value.outcome, outcomeAt: view.closeAt, byUserId: null, byLineUserId: null, via: 'system', skipReason: null,
  });
  await appendAudit(p.tx, {
    actorType: 'system', actorId: null, action: 'round.close', targetType: 'round',
    targetId: `${p.patient.id}/${roundId(v.date, v.round)}`, details: { to: row.outcome }, at: p.now,
  });
  return row;
}

/** After an outcome: close the group thread if the group was told, else the optional "taken" note (rules 1, 5). */
async function closeOut(p: Plan, row: RoundRecordRow): Promise<void> {
  const { outcome, outcomeAt } = row;
  if (!outcome || !outcomeAt) return;
  const written = writtenFor(p, row.date, row.round);
  const told = written.some((n) => n.recipientKind === 'group' && n.step === 'group');
  const step = told ? 'close' : 'taken';
  if (written.some((n) => n.step === step)) return;
  if (!told && !(shouldNotifyGroupOnTaken(p.ctx.settings, outcome) && takenNoteDue(outcomeAt, p.now))) return;
  const { group } = await p.recipients();
  if (group.length === 0) return;
  const c = roundContext(p.deps, p.patient, p.ctx, row.date, row.round, p.now, 'group');
  const by = row.byUserId ? (await userNames(p.tx, [row.byUserId])).get(row.byUserId) ?? null : null;
  const line = told ? groupClosed(c, outcome, outcomeAt, by) : groupTaken(c, outcomeAt);
  p.rows.push(...rowsFor(p.patient.id, { date: row.date, round: row.round, step, reminder: false }, group, { line }, p.now));
}

/** Rounds of yesterday and today: yesterday's bedtime can close after midnight. */
async function planRounds(p: Plan, from: DateKey, to: DateKey): Promise<void> {
  const records = await roundRecordsBetween(p.tx, [p.patient.id], from, to);
  const byKey = new Map(records.map((r) => [recordKey(r.date, r.round), r]));
  for (const date of [from, to]) {
    for (const round of roundsOn(p.ctx, date)) {
      const row = byKey.get(recordKey(date, round));
      const v = buildView(p.ctx, p.now, date, round, row);
      if (v.state === 'upcoming') continue;
      if (v.state === 'alerting') { await remind(p, v); continue; }
      const closed = row?.outcome ? row : await closeRound(p, v);
      if (closed) await closeOut(p, closed);
    }
  }
}

/** Raise an urgent alert once per missed streak, then repeat it every 60 minutes, twice (BRD 4.6). */
async function planUrgent(p: Plan): Promise<void> {
  const urgent = await findUrgent(p.tx, systemAccess(p.patient), p.now);
  const last = urgent?.rounds[urgent.rounds.length - 1];
  if (!urgent || !last) return;
  const { row, created } = await raiseUrgentAlert(p.tx, { patientId: p.patient.id, lastMissedRound: urgent.lastMissedRound, raisedAt: p.now });
  let repeat = 0;
  if (!created) {
    if (!urgentRenotifyDue(row, p.now)) return;
    repeat = await bumpUrgentRenotify(p.tx, row.id);
    if (repeat === 0) return;
  }
  const step = repeat === 0 ? 'urgent' : `urgent_${repeat}`;
  const recipients = await p.recipients();
  const priv = roundContext(p.deps, p.patient, p.ctx, last.date, last.round, p.now, 'private');
  const o = { date: last.date, round: last.round, step, reminder: false };
  p.rows.push(...rowsFor(p.patient.id, o, recipients.caregiver, {
    line: urgentCaregiver(priv, repeat), push: pushPayload('urgent', priv),
  }, p.now));
  if (created && urgentToGroup(p.now, p.ctx.settings)) {
    const group = roundContext(p.deps, p.patient, p.ctx, last.date, last.round, p.now, 'group');
    p.rows.push(...rowsFor(p.patient.id, o, recipients.group, { line: urgentGroup(group) }, p.now));
  }
}

/**
 * Plan one patient inside the caller's transaction. Returns the number of rows written, or null when another
 * worker holds this patient.
 */
export async function planPatient(deps: Deps, tx: Db, patient: PatientRow, now: Date): Promise<number | null> {
  if (!(await tryLockPatientWork(tx, patient.id))) return null;
  const to = dateKey(now);
  const from = addDays(to, -1);
  let cached: Recipients | null = null;
  const p: Plan = {
    deps, tx, patient, now,
    ctx: await loadContext(tx, systemAccess(patient), from),
    written: await notificationsBetween(tx, patient.id, from, to),
    recipients: async () => (cached ??= await recipientsOf(tx, patient.id)),
    rows: [],
  };
  await planRounds(p, from, to);
  await planUrgent(p);
  return insertNotifications(tx, p.rows);
}
