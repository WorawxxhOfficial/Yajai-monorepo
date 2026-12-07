/**
 * `ApiClient` over the local demo data (FR-DEMO-1, FR-DEMO-2). Same shapes and the same domain rules as
 * the server, so screens cannot tell the difference. Only bundled in VITE_DEMO=1 builds.
 */
import {
  DEFAULT_ESCALATION, DEFAULT_SCHEDULE, ERROR_INFO, type DateKey, type Me, type Patient, type RoundKey,
  type RoundRecord as RoundRecordDto, type RoundView as RoundViewDto, type TodayResponse,
} from '@yajai/contract';
import {
  decideOutcome, escalationSteps, isLowStock, refillDueDate, refillPlan, remainingRounds, slotOfRound, stepFired,
} from '@yajai/domain';
import { ApiError, type ApiClient } from '../api/client';
import { m } from '../messages';
import { demoData } from './data';
import { demoActions } from './store';
import {
  dayRounds, demoNow, demoRefill, demoRound, demoUrgent, medsOf, memberName, patientOf, type DayRound,
} from './model';
import { ME, type AppData } from './seed';

const DEMO_ME: Me = { id: ME, email: null, displayName: m.demo.me, lineLinked: true, isOperator: false };

function patientDto(d: AppData, id: string): Patient {
  const p = patientOf(d, id);
  const dev = d.devices[p.deviceId];
  return {
    id: p.id, displayName: p.name, initial: p.initial, age: p.age ?? null, phone: p.phone ?? null, schedule: p.schedule,
    myRole: 'caregiver', healthNote: p.healthNote ?? null, lineGroupName: p.groupName ?? null, createdAt: dev.lastSeen,
    device: { id: p.deviceId, online: dev.online, lastSeenAt: dev.lastSeen, fw: dev.fw, slot: dev.slot, trayHasPills: dev.trayHasPills },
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

const notFound = () => new ApiError('NOT_FOUND', ERROR_INFO.NOT_FOUND.message, 404);
const pause = () => new Promise((r) => setTimeout(r, 120));

export class DemoApiClient implements ApiClient {
  me = async () => DEMO_ME;
  register = async () => DEMO_ME;
  login = async () => DEMO_ME;
  logout = async () => undefined;

  listPatients = async () => {
    const d = demoData.get();
    return d.patients.map((p) => patientDto(d, p.id));
  };

  createPatient: ApiClient['createPatient'] = async (body) => {
    const id = `p-${Date.now().toString(36)}`;
    const now = demoNow(demoData.get()).toISOString();
    demoData.set((d) => ({
      ...d,
      patients: [...d.patients, {
        id, name: body.displayName, initial: body.initial ?? Array.from(body.displayName)[0] ?? '?', deviceId: 'YJ-0000',
        schedule: body.schedule ?? DEFAULT_SCHEDULE, members: [{ id: ME, name: m.demo.me, initial: 'อ', role: 'caregiver' }],
      }],
      settings: { ...d.settings, [id]: DEFAULT_ESCALATION },
      refill: { ...d.refill, [id]: { startDate: d.seedDate, nextSlot: 1 } },
      devices: { ...d.devices, 'YJ-0000': { online: false, lastSeen: now, slot: 0, trayHasPills: false, fw: '0.1.0' } },
    }));
    return patientDto(demoData.get(), id);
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
}
