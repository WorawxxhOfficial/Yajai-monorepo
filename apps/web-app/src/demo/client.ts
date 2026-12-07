/**
 * `ApiClient` over the local demo data (FR-DEMO-1, FR-DEMO-2). Same shapes and the same domain rules as
 * the server, so screens cannot tell the difference. Only bundled in VITE_DEMO=1 builds.
 */
import {
  DEFAULT_ESCALATION, DEFAULT_SCHEDULE, ERROR_INFO, PASSWORD_RESET_MINUTES, HISTORY_CSV_HEADER, LINK_CODE_MINUTES, ROUND_OUTCOMES, type DateKey, type ErrorCode, type HistoryResponse, type Me,
  type Medication as MedicationDto, type MedicationBody, type Patient, type RoundKey, type RoundRecord as RoundRecordDto,
  type RoundState, type RoundView as RoundViewDto, type TodayResponse,
} from '@yajai/contract';
import {
  addDays, adherence, dayStart, daysBetween, decideOutcome, decideSnooze, escalationSteps, isLowStock, refillDueDate, refillPlan,
  remainingRounds, slotCheck, slotOfRound, stepFired, validateSchedule,
} from '@yajai/domain';
import { ApiError, type ApiClient } from '../api/client';
import { m } from '../messages';
import { demoData } from './data';
import * as device from './device';
import { demoActions } from './store';
import {
  dayRounds, demoActivity, demoNow, demoRefill, demoRound, demoUrgent, medsOf, memberName, patientOf, roundsWithMeds, type DayRound,
} from './model';
import { ME, type AppData } from './seed';
import type { Medication } from './types';

/** a made-up LINE id: the demo talks to no LINE bot */
const DEMO_BOT = '@yajai-demo';
const DEMO_ME: Me = { id: ME, email: null, displayName: m.demo.me, lineLinked: true, isOperator: false };

function patientDto(d: AppData, id: string): Patient {
  const p = patientOf(d, id);
  const dev = p.deviceId ? d.devices[p.deviceId] : undefined;
  return {
    id: p.id, displayName: p.name, initial: p.initial, age: p.age ?? null, phone: p.phone ?? null, schedule: p.schedule,
    myRole: 'caregiver', healthNote: p.healthNote ?? null, lineGroupName: p.groupName ?? null, createdAt: dayStart(d.seedDate).toISOString(),
    device: p.deviceId && dev
      ? { id: p.deviceId, online: dev.online, lastSeenAt: dev.lastSeen, fw: dev.fw, slot: dev.slot, trayHasPills: dev.trayHasPills }
      : null,
  };
}

function recordDto(d: AppData, pid: string, r: DayRound): RoundRecordDto | null {
  const rec = r.record;
  if (!rec) return null;
  const byGroup = rec.via === 'line_group';
  return {
    outcome: rec.outcome ?? null,
    outcomeAt: rec.at ?? null,
    by: rec.by ? { type: byGroup ? 'line' : 'user', id: rec.by, name: memberName(d, pid, rec.by) } : null,
    via: rec.via ?? null,
    skipReason: rec.reason ?? null,
    snoozes: (rec.snoozes ?? []).map((s) => ({ ...s, by: { type: 'user', id: ME, name: memberName(d, pid, ME) } })),
    claim: rec.claimedBy ? { lineUserId: rec.claimedBy, name: memberName(d, pid, rec.claimedBy), at: rec.at ?? r.start.toISOString(), active: true } : null,
  };
}

function roundDto(d: AppData, pid: string, r: DayRound): RoundViewDto {
  const now = demoNow(d);
  const p = patientOf(d, pid);
  const steps = escalationSteps(r.date, p.schedule, r.round, d.settings[pid], r.facts.snoozes);
  return {
    date: r.date, round: r.round, start: r.start.toISOString(), closeAt: r.closeAt.toISOString(), state: r.state,
    minutesLate: r.minutesLate, pills: r.pills, slot: slotOfRound(d.refill[pid].startDate, r.date, r.round),
    steps: steps.map((s) => ({
      kind: s.kind, at: s.at.toISOString(), time: s.time, suppressed: s.suppressed, fired: stepFired(s, now), notifications: [],
    })),
    snoozedUntil: r.snoozedUntil?.toISOString() ?? null,
    record: recordDto(d, pid, r),
  };
}

function stock(d: AppData, pid: string): TodayResponse['stock'] {
  const { startDate } = demoRefill(d, pid);
  const plan = refillPlan(medsOf(d, pid));
  const left = remainingRounds(plan, startDate, patientOf(d, pid).schedule, demoNow(d));
  return { remainingRounds: left, low: isLowStock(left, d.settings[pid].lowStockRounds), refillDueDate: refillDueDate(plan, startDate) };
}

const fail = (code: ErrorCode, details: Record<string, unknown> = {}) =>
  new ApiError(code, ERROR_INFO[code].message, ERROR_INFO[code].status, details);
const notFound = () => fail('NOT_FOUND');

function medDto(x: Medication): MedicationDto {
  return {
    id: x.id, patientId: x.patientId, name: x.name, dose: x.dose ?? null, perDose: x.perDose, rounds: x.rounds, food: x.food,
    note: x.note ?? null, updatedAt: new Date(0).toISOString(),
  };
}

/** The slot check of FR-MED-3, as the server does it. */
function checkSlots(d: AppData, pid: string, replaces: string | null, body: MedicationBody) {
  const others = medsOf(d, pid).filter((x) => x.id !== replaces);
  const { over, crowded } = slotCheck([...others, { perDose: body.perDose, rounds: body.rounds }]);
  if (over.length > 0) throw fail('SLOT_OVERFILLED', { rounds: over });
  return crowded;
}

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const pause = () => new Promise((r) => setTimeout(r, 120));

export class DemoApiClient implements ApiClient {
  me = async () => DEMO_ME;
  register = async () => DEMO_ME;
  login = async () => DEMO_ME;
  logout = async () => undefined;
  authConfig = async () => ({ google: false });
  requestPasswordReset = async () => undefined;
  /** the demo has no accounts, so no reset link can be valid */
  resetPassword = async () => { throw fail('RESET_LINK_INVALID'); };

  listPatients = async () => {
    const d = demoData.get();
    return d.patients.map((p) => patientDto(d, p.id));
  };

  createPatient: ApiClient['createPatient'] = async (body) => {
    const id = `p-${Date.now().toString(36)}`;
    demoData.set((d) => ({
      ...d,
      patients: [...d.patients, {
        id, name: body.displayName, initial: body.initial ?? Array.from(body.displayName)[0] ?? '?', deviceId: null,
        schedule: body.schedule ?? DEFAULT_SCHEDULE, members: [{ id: ME, name: m.demo.me, initial: 'อ', role: 'caregiver' }],
      }],
      settings: { ...d.settings, [id]: DEFAULT_ESCALATION },
      refill: { ...d.refill, [id]: { startDate: d.seedDate, nextSlot: 1 } },
    }));
    return patientDto(demoData.get(), id);
  };

  updatePatient: ApiClient['updatePatient'] = async (pid, body) => {
    patientOf(demoData.get(), pid);
    const opt = <T,>(v: T | null | undefined) => (v === null ? undefined : v);
    demoData.set((d) => ({
      ...d,
      patients: d.patients.map((p) => (p.id !== pid ? p : {
        ...p,
        name: body.displayName ?? p.name,
        initial: body.initial ?? p.initial,
        age: body.age === undefined ? p.age : opt(body.age),
        phone: body.phone === undefined ? p.phone : opt(body.phone),
        healthNote: body.healthNote === undefined ? p.healthNote : opt(body.healthNote),
      })),
    }));
    return patientDto(demoData.get(), pid);
  };

  deletePatient: ApiClient['deletePatient'] = async (pid, confirmName) => {
    if (patientOf(demoData.get(), pid).name !== confirmName.trim()) throw fail('CONFIRM_NAME_MISMATCH');
    demoActions.deletePatient(pid);
  };

  today = async (pid: string): Promise<TodayResponse> => {
    const d = demoData.get();
    if (!d.patients.some((p) => p.id === pid)) throw notFound();
    const u = demoUrgent(d, pid);
    return {
      patient: patientDto(d, pid), date: d.seedDate, serverTime: demoNow(d).toISOString(),
      rounds: dayRounds(d, pid, d.seedDate).map((r) => roundDto(d, pid, r)),
      urgent: u ? {
        lastMissedRound: u.lastMissedId, raisedAt: u.rounds[u.rounds.length - 1].closeAt.toISOString(), notified: [],
        rounds: u.rounds.map((r) => ({ date: r.date, round: r.round, start: r.start.toISOString() })),
      } : null,
      device: patientDto(d, pid).device,
      stock: stock(d, pid),
    };
  };

  round = async (pid: string, date: DateKey, round: RoundKey) => {
    const d = demoData.get();
    if (!d.patients.some((p) => p.id === pid)) throw notFound();
    return { patient: patientDto(d, pid), round: roundDto(d, pid, demoRound(d, pid, date, round)) };
  };

  confirm = async (pid: string, date: DateKey, round: RoundKey) => {
    await pause();
    const d = demoData.get();
    const r = demoRound(d, pid, date, round);
    const decision = decideOutcome(r, 'confirm', demoNow(d));
    if (!decision.ok) {
      throw new ApiError(decision.code, ERROR_INFO[decision.code].message, ERROR_INFO[decision.code].status, { record: recordDto(d, pid, r) });
    }
    demoActions.confirmTaken(pid, date, round);
    const after = demoData.get();
    return roundDto(after, pid, demoRound(after, pid, date, round));
  };

  skip: ApiClient['skip'] = async (pid, date, round, reason) => {
    await pause();
    const d = demoData.get();
    const decision = decideOutcome(demoRound(d, pid, date, round), 'skip', demoNow(d));
    if (!decision.ok) throw fail(decision.code);
    demoActions.skip(pid, date, round, reason);
    const after = demoData.get();
    return roundDto(after, pid, demoRound(after, pid, date, round));
  };

  snooze: ApiClient['snooze'] = async (pid, date, round) => {
    await pause();
    const d = demoData.get();
    const decision = decideSnooze(demoRound(d, pid, date, round), 'caregiver', demoNow(d));
    if (!decision.ok) throw fail(decision.code);
    demoActions.snooze(pid, date, round);
    const after = demoData.get();
    return roundDto(after, pid, demoRound(after, pid, date, round));
  };

  /** the demo device dispenses at once, so the round closes on the press */
  take: ApiClient['take'] = async (pid, date, round) => {
    await pause();
    const d = demoData.get();
    const p = patientOf(d, pid);
    if (!p.deviceId) throw fail('DEVICE_NOT_PAIRED');
    if (!d.devices[p.deviceId]?.online) throw fail('DEVICE_OFFLINE');
    const decision = decideOutcome(demoRound(d, pid, date, round), 'take', demoNow(d));
    if (!decision.ok) throw fail(decision.code);
    demoActions.taken(pid, date, round, decision.value.outcome);
    const after = demoData.get();
    return roundDto(after, pid, demoRound(after, pid, date, round));
  };

  ackUrgent: ApiClient['ackUrgent'] = async (pid, lastMissedRound) => {
    const u = demoUrgent(demoData.get(), pid);
    if (!u || u.lastMissedId !== lastMissedRound) throw fail('URGENT_NOT_ACTIVE');
    demoActions.ackUrgent(pid, lastMissedRound);
  };

  medications: ApiClient['medications'] = async (pid) => medsOf(demoData.get(), pid).map(medDto);

  addMedication: ApiClient['addMedication'] = async (pid, body) => {
    const crowdedRounds = checkSlots(demoData.get(), pid, null, body);
    const med: Medication = {
      id: `m-${Date.now().toString(36)}`, patientId: pid, name: body.name, dose: body.dose ?? undefined, perDose: body.perDose,
      rounds: body.rounds, food: body.food, note: body.note ?? undefined,
    };
    demoActions.saveMed(med);
    return { medication: medDto(med), crowdedRounds };
  };

  updateMedication: ApiClient['updateMedication'] = async (id, body) => {
    const d = demoData.get();
    const old = d.meds.find((x) => x.id === id);
    if (!old) throw notFound();
    const crowdedRounds = checkSlots(d, old.patientId, id, body);
    const med: Medication = { ...old, ...body, dose: body.dose ?? undefined, note: body.note ?? undefined };
    demoActions.saveMed(med);
    return { medication: medDto(med), crowdedRounds };
  };

  deleteMedication: ApiClient['deleteMedication'] = async (id) => { demoActions.deleteMed(id); };

  settings: ApiClient['settings'] = async (pid) => {
    const d = demoData.get();
    return { schedule: patientOf(d, pid).schedule, escalation: d.settings[pid] };
  };

  patchSettings: ApiClient['patchSettings'] = async (pid, patch) => {
    if (patch.schedule) {
      const problems = validateSchedule(patch.schedule);
      if (problems.length > 0) throw fail('SCHEDULE_INVALID', { problems });
      demoActions.setSchedule(pid, patch.schedule);
    }
    if (patch.escalation) demoActions.patchEscalation(pid, patch.escalation);
    return this.settings(pid);
  };

  history: ApiClient['history'] = async (pid, from, to) => {
    const d = demoData.get();
    const days = Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(from, i));
    const grid = days.map((date) => ({ date, rounds: dayRounds(d, pid, date) }));
    const states = grid.flatMap((g) => g.rounds.map((r) => r.state));
    const counts = Object.fromEntries([...ROUND_OUTCOMES, 'upcoming', 'alerting'].map((st) => [st, states.filter((x) => x === st).length])) as Record<RoundState, number>;
    const res: HistoryResponse = {
      from, to, rounds: roundsWithMeds(d, pid),
      days: grid.map((g) => ({ date: g.date, cells: g.rounds.map((r) => ({ round: r.round, state: r.state })) })),
      adherence: adherence(states), counts,
    };
    return res;
  };

  historyCsv: ApiClient['historyCsv'] = async (pid, from, to) => {
    const d = demoData.get();
    const rows = (await this.history(pid, from, to)).days.flatMap((day) => dayRounds(d, pid, day.date)
      .flatMap((r) => (r.state === 'upcoming' || r.state === 'alerting' ? [] : [{ ...r, outcome: r.state }]))
      .map((r) => [r.date, m.labels.round[r.round], patientOf(d, pid).schedule[r.round], m.labels.outcome[r.outcome],
        r.record?.at ?? '', memberName(d, pid, r.record?.by), r.record?.via ? m.via[r.record.via] : '',
        r.record?.reason ? m.labels.skipReason[r.record.reason] : '']));
    const text = [HISTORY_CSV_HEADER, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
    return new Blob([String.fromCharCode(0xfeff), text], { type: 'text/csv' });
  };

  activity: ApiClient['activity'] = async (pid) => ({ items: demoActivity(demoData.get(), pid).slice(0, 50), nextCursor: null });

  members: ApiClient['members'] = async (pid) => {
    const p = patientOf(demoData.get(), pid);
    return {
      items: p.members.flatMap((x) => (x.role === 'group' ? [] : [{
        userId: x.id, displayName: x.name, role: x.role, relation: x.relation ?? null, lineLinked: true, isMe: x.id === ME,
      }])),
      lineGroup: p.groupName ? { name: p.groupName, linkedAt: demoNow(demoData.get()).toISOString() } : null,
    };
  };

  createInvite: ApiClient['createInvite'] = async () => ({
    url: `${window.location.origin}/#/invite/demo-${crypto.randomUUID()}`,
    expiresAt: addDays(demoData.get().seedDate, 7) + 'T00:00:00+07:00',
  });

  acceptInvite: ApiClient['acceptInvite'] = async () => ({ patientId: patientOf(demoData.get(), demoData.get().activePatientId).id });

  removeMember: ApiClient['removeMember'] = async (pid, userId) => {
    const p = patientOf(demoData.get(), pid);
    const target = p.members.find((x) => x.id === userId);
    if (!target) throw notFound();
    if (target.role === 'caregiver' && p.members.filter((x) => x.role === 'caregiver').length <= 1) throw fail('LAST_CAREGIVER');
    demoActions.removeMember(pid, userId);
  };

  memberResetLink: ApiClient['memberResetLink'] = async () => ({
    url: `${window.location.origin}/#/reset/demo-${crypto.randomUUID()}`,
    expiresAt: new Date(demoNow(demoData.get()).getTime() + PASSWORD_RESET_MINUTES * 60_000).toISOString(),
  });

  claimDevice: ApiClient['claimDevice'] = async (body) => device.claimDevice(body);
  pairing: ApiClient['pairing'] = async (id) => device.pairingStatus(id);
  unpairDevice: ApiClient['unpairDevice'] = async (pid) => device.unpair(pid);
  deviceCommand: ApiClient['deviceCommand'] = async (pid) => {
    if (!patientOf(demoData.get(), pid).deviceId) throw notFound();
  };
  slots: ApiClient['slots'] = async (pid) => device.slots(pid);
  refill: ApiClient['refill'] = async (pid) => device.refillState(pid);
  refillStep: ApiClient['refillStep'] = async (pid, step) => {
    await pause();
    return device.refillStep(pid, step);
  };

  lineStatus: ApiClient['lineStatus'] = async (pid) => {
    const p = patientOf(demoData.get(), pid);
    return { meLinked: true, patientLinked: false, groupLinked: Boolean(p.groupName), groupName: p.groupName ?? null, botBasicId: DEMO_BOT };
  };
  lineLinkCode: ApiClient['lineLinkCode'] = async (target) => {
    const code = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(demoNow(demoData.get()).getTime() + LINK_CODE_MINUTES * 60_000).toISOString();
    return { code, expiresAt, instruction: target?.purpose === 'group' ? `ผูก ${code}` : code, botBasicId: DEMO_BOT };
  };
  unlinkLineGroup: ApiClient['unlinkLineGroup'] = async (pid) => {
    if (!patientOf(demoData.get(), pid).groupName) throw notFound();
    demoData.set((d) => ({ ...d, patients: d.patients.map((p) => (p.id === pid ? { ...p, groupName: undefined } : p)) }));
  };
  /** push needs a real server: the demo has none, so the app does not offer it */
  vapidKey: ApiClient['vapidKey'] = async () => null;
  savePushSubscription: ApiClient['savePushSubscription'] = async () => undefined;
  deletePushSubscription: ApiClient['deletePushSubscription'] = async () => undefined;
}
