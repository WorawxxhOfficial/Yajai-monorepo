import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { RoundActionResponseSchema, TodayResponseSchema } from '@yajai/contract';
import { auditLog, roundRecords } from '../src/db/schema';
import {
  addMedication, addMember, createPatient, idem, registerAgent, startHarness, type Agent, type Harness,
} from './harness';

let h: Harness;
let nongA: Agent;
let khunB: Agent;
let pid: string;
const D = '2026-12-06';

beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });
beforeEach(async () => {
  h.clock.set(D, '12:22');
  nongA = await registerAgent(h.app, 'น้องเอ');
  khunB = await registerAgent(h.app, 'คุณบี');
  pid = await createPatient(nongA);
  await addMember(h.db, pid, khunB.id, 'caregiver');
  await addMedication(h.db, pid, ['morning', 'noon']);
  await addMedication(h.db, pid, ['noon'], 2);
});

const today = async (a: Agent) => TodayResponseSchema.parse((await a.call({ method: 'GET', url: `/api/v1/patients/${pid}/today` })).json());
const confirm = (a: Agent, date: string, round: string, headers: Record<string, string> = idem()) =>
  a.call({ method: 'POST', url: `/api/v1/patients/${pid}/rounds/${date}/${round}/confirm`, headers, payload: {} });

describe('GET /patients/:id/today (FR-D1-1, FR-D1-3)', () => {
  it('lists only rounds with meds, with live state, pills and the ladder', async () => {
    const t = await today(nongA);
    expect(t.date).toBe(D);
    expect(t.rounds.map((r) => [r.round, r.state, r.pills])).toEqual([['morning', 'missed', 1], ['noon', 'alerting', 3]]);
    const noon = t.rounds[1];
    expect(noon.minutesLate).toBe(22);
    expect(noon.steps.map((s) => `${s.time}:${s.kind}:${s.fired ? 'fired' : 'todo'}`)).toEqual([
      '12:00:device:fired', '12:10:repeat:fired', '12:20:caregiver:fired', '12:30:group:todo', '13:00:final:todo', '14:00:close:todo',
    ]);
    expect(t.urgent).toBeNull();
  });

  it('is 404 for people who are not members, so the patient’s existence is not revealed', async () => {
    const stranger = await registerAgent(h.app);
    const res = await stranger.call({ method: 'GET', url: `/api/v1/patients/${pid}/today` });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });

  it('raises an urgent alert after two missed rounds in a row (BRD 4.6)', async () => {
    h.clock.set('2026-12-07', '12:22'); // yesterday noon and today morning closed with no outcome
    const t = await today(nongA);
    expect(t.urgent).toMatchObject({ lastMissedRound: '2026-12-07_morning' });
    expect(t.urgent?.rounds.map((r) => `${r.date}_${r.round}`)).toEqual(['2026-12-06_noon', '2026-12-07_morning']);
  });
});

describe('POST .../confirm (FR-D2-2, FR-D2-4, FR-D2-5)', () => {
  it('records the caregiver confirm and stops the ladder', async () => {
    const res = await confirm(nongA, D, 'noon');
    expect(res.statusCode).toBe(200);
    const { round } = RoundActionResponseSchema.parse(res.json());
    expect(round.state).toBe('confirmed');
    expect(round.record).toMatchObject({ outcome: 'confirmed', via: 'app', by: { type: 'user', id: nongA.id, name: 'น้องเอ' } });
    const audit = await h.db.select().from(auditLog).where(eq(auditLog.targetId, `${pid}/${D}_noon`));
    expect(audit.map((a) => a.action)).toEqual(['round.confirm']);
  });

  it('replays the stored answer for a repeated Idempotency-Key and writes once', async () => {
    const headers = idem();
    const first = await confirm(nongA, D, 'noon', headers);
    h.clock.set(D, '12:25');
    const again = await confirm(nongA, D, 'noon', headers);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(first.json());
    const audit = await h.db.select().from(auditLog).where(eq(auditLog.targetId, `${pid}/${D}_noon`));
    expect(audit).toHaveLength(1);
  });

  it('refuses a missing key and a key reused for another request', async () => {
    const none = await nongA.call({ method: 'POST', url: `/api/v1/patients/${pid}/rounds/${D}/noon/confirm`, payload: {} });
    expect(none.json().error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const headers = idem();
    await confirm(nongA, D, 'noon', headers);
    const reused = await confirm(nongA, D, 'morning', headers);
    expect(reused.statusCode).toBe(422);
    expect(reused.json().error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('answers 409 with who closed the round when someone was first', async () => {
    await confirm(khunB, D, 'noon');
    const late = await confirm(nongA, D, 'noon');
    expect(late.statusCode).toBe(409);
    expect(late.json().error).toMatchObject({
      code: 'ROUND_ALREADY_CLOSED',
      details: { record: { outcome: 'confirmed', by: { type: 'user', name: 'คุณบี' } } },
    });
  });

  it('lets exactly one of two simultaneous confirms win', async () => {
    const [a, b] = await Promise.all([confirm(nongA, D, 'noon'), confirm(khunB, D, 'noon')]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    const rows = await h.db.select().from(roundRecords).where(and(eq(roundRecords.patientId, pid), eq(roundRecords.round, 'noon')));
    expect(rows).toHaveLength(1);
  });

  it('refuses rounds that have not started or have no meds', async () => {
    const res = await confirm(nongA, D, 'evening');
    expect(res.json().error.code).toBe('ROUND_HAS_NO_MEDS');
    const beforeMeds = await confirm(nongA, '2026-12-05', 'noon');
    expect(beforeMeds.json().error.code).toBe('ROUND_HAS_NO_MEDS');
    await addMedication(h.db, pid, ['evening']);
    const early = await confirm(nongA, D, 'evening');
    expect(early.statusCode).toBe(409);
    expect(early.json().error.code).toBe('ROUND_NOT_OPEN');
  });

  it('backfills a missed round within 24 hours of its close and audits it (BRD 4.1)', async () => {
    const ok = await confirm(nongA, D, 'morning'); // morning closed 10:00, it is 12:22
    expect(ok.statusCode).toBe(200);
    const audit = await h.db.select().from(auditLog).where(eq(auditLog.targetId, `${pid}/${D}_morning`));
    expect(audit[0]).toMatchObject({ action: 'round.backfill', details: { from: null, to: 'confirmed' } });
    h.clock.set('2026-12-07', '14:01'); // noon closed 14:00 yesterday
    const tooLate = await confirm(nongA, D, 'noon');
    expect(tooLate.json().error.code).toBe('BACKFILL_WINDOW_PASSED');
  });

  it('checks permissions on the server: patients cannot confirm, strangers get 404 (BRD 9.4)', async () => {
    const patient = await registerAgent(h.app, 'คุณยาย');
    await addMember(h.db, pid, patient.id, 'patient');
    const res = await confirm(patient, D, 'noon');
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('FORBIDDEN');
    const stranger = await registerAgent(h.app);
    expect((await confirm(stranger, D, 'noon')).statusCode).toBe(404);
  });

  it('validates the path', async () => {
    const res = await confirm(nongA, '2026-02-30', 'noon');
    expect(res.statusCode).toBe(400);
    expect((await confirm(nongA, D, 'lunch')).statusCode).toBe(400);
  });
});

describe('GET .../rounds/:date/:round (FR-D2-1, FR-D2-3)', () => {
  it('shows a closed round with its result', async () => {
    await confirm(nongA, D, 'noon');
    const res = await nongA.call({ method: 'GET', url: `/api/v1/patients/${pid}/rounds/${D}/noon` });
    expect(res.statusCode).toBe(200);
    expect(res.json().round).toMatchObject({ state: 'confirmed', record: { by: { name: 'น้องเอ' } } });
  });
});

const act = (a: Agent, kind: 'skip' | 'snooze', date: string, round: string, payload: object = {}) =>
  a.call({ method: 'POST', url: `/api/v1/patients/${pid}/rounds/${date}/${round}/${kind}`, headers: idem(), payload });

describe('POST .../skip (FR-D2-2)', () => {
  it('closes the round as skipped with the reason and audits it', async () => {
    const res = await act(nongA, 'skip', D, 'noon', { reason: 'doctor' });
    expect(res.statusCode).toBe(200);
    const r = RoundActionResponseSchema.parse(res.json()).round;
    expect([r.state, r.record?.skipReason, r.record?.by?.name]).toEqual(['skipped', 'doctor', 'น้องเอ']);
    const audit = await h.db.select().from(auditLog).where(eq(auditLog.action, 'round.skip'));
    expect(audit).toHaveLength(1);
  });

  it('allows skipping a round that has not started yet (BRD Q5) but not a closed one', async () => {
    h.clock.set(D, '06:00');
    expect((await act(nongA, 'skip', D, 'noon', { reason: 'away' })).statusCode).toBe(200);
    h.clock.set(D, '12:22');
    const closed = await act(nongA, 'skip', D, 'morning', { reason: 'away' });
    expect([closed.statusCode, closed.json().error.code]).toEqual([409, 'ROUND_ALREADY_CLOSED']);
  });

  it('rejects an unknown reason and refuses patients (BRD 9.4)', async () => {
    expect((await act(nongA, 'skip', D, 'noon', { reason: 'bored' })).statusCode).toBe(400);
    const patient = await registerAgent(h.app);
    await addMember(h.db, pid, patient.id, 'patient');
    expect((await act(patient, 'skip', D, 'noon', { reason: 'away' })).json().error.code).toBe('FORBIDDEN');
  });
});

describe('POST .../snooze (BRD 4.4)', () => {
  it('gives caregivers 15 minutes once per round, shared by all caregivers (BRD Q13)', async () => {
    const first = RoundActionResponseSchema.parse((await act(nongA, 'snooze', D, 'noon')).json()).round;
    expect(first.snoozedUntil).toBe(new Date(Date.UTC(2026, 11, 6, 5, 37)).toISOString());
    expect(first.record?.snoozes.map((s) => [s.role, s.minutes, s.by.name])).toEqual([['caregiver', 15, 'น้องเอ']]);
    const again = await act(khunB, 'snooze', D, 'noon');
    expect([again.statusCode, again.json().error.code]).toEqual([409, 'SNOOZE_LIMIT_REACHED']);
  });

  it('gives patients 10 minutes up to twice', async () => {
    const patient = await registerAgent(h.app);
    await addMember(h.db, pid, patient.id, 'patient');
    const r = RoundActionResponseSchema.parse((await act(patient, 'snooze', D, 'noon')).json()).round;
    expect(r.record?.snoozes.map((s) => [s.role, s.minutes])).toEqual([['patient', 10]]);
    expect((await act(patient, 'snooze', D, 'noon')).statusCode).toBe(200);
    expect((await act(patient, 'snooze', D, 'noon')).json().error.code).toBe('SNOOZE_LIMIT_REACHED');
  });

  it('refuses rounds that are not alerting', async () => {
    expect((await act(nongA, 'snooze', D, 'evening')).json().error.code).toBe('ROUND_HAS_NO_MEDS');
    h.clock.set(D, '11:00');
    expect((await act(nongA, 'snooze', D, 'noon')).json().error.code).toBe('ROUND_NOT_OPEN');
  });
});

describe('POST /patients/:id/urgent/ack (FR-D3-2, BRD 4.6)', () => {
  const ack = (a: Agent, lastMissedRound: string) =>
    a.call({ method: 'POST', url: `/api/v1/patients/${pid}/urgent/ack`, headers: idem(), payload: { lastMissedRound } });

  it('records who checked, hides the alert, and remembers it for the same streak', async () => {
    h.clock.set('2026-12-07', '12:22');
    expect((await today(nongA)).urgent?.lastMissedRound).toBe('2026-12-07_morning');
    const res = await ack(khunB, '2026-12-07_morning');
    expect([res.statusCode, res.json()]).toEqual([200, { ok: true }]);
    expect((await today(nongA)).urgent).toBeNull();
    const audit = await h.db.select().from(auditLog).where(eq(auditLog.action, 'urgent.ack'));
    expect(audit.map((a) => a.actorId)).toEqual([khunB.id]);
  });

  it('refuses a stale id and a second ack of the same alert', async () => {
    h.clock.set('2026-12-07', '12:22');
    expect((await ack(nongA, '2026-12-06_noon')).json().error.code).toBe('URGENT_NOT_ACTIVE');
    expect((await ack(nongA, '2026-12-07_morning')).statusCode).toBe(200);
    expect((await ack(khunB, '2026-12-07_morning')).json().error.code).toBe('URGENT_NOT_ACTIVE');
  });

  it('raises again when the streak grows to a third miss (BRD Q10)', async () => {
    h.clock.set('2026-12-07', '12:22');
    await ack(nongA, '2026-12-07_morning');
    h.clock.set('2026-12-07', '15:00'); // today noon closed missed
    expect((await today(nongA)).urgent?.lastMissedRound).toBe('2026-12-07_noon');
  });

  it('is caregiver only (BRD Q6)', async () => {
    h.clock.set('2026-12-07', '12:22');
    const patient = await registerAgent(h.app);
    await addMember(h.db, pid, patient.id, 'patient');
    expect((await ack(patient, '2026-12-07_morning')).json().error.code).toBe('FORBIDDEN');
  });
});
