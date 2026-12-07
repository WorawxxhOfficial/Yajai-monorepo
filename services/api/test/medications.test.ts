import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { MedicationListSchema, MedicationSaveResponseSchema, TodayResponseSchema } from '@yajai/contract';
import { auditLog } from '../src/db/schema';
import { addMember, createPatient, idem, registerAgent, startHarness, type Agent, type Harness } from './harness';

let h: Harness;
let a: Agent;
let pid: string;
const D = '2026-12-06';
const med = { name: 'ยาลดความดัน', dose: '5 mg', perDose: 1, rounds: ['morning', 'noon'], food: 'after' };

beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });
beforeEach(async () => {
  h.clock.set(D, '06:00');
  a = await registerAgent(h.app);
  pid = await createPatient(a);
});

const add = (agent: Agent, body: object) => agent.call({ method: 'POST', url: `/api/v1/patients/${pid}/medications`, headers: idem(), payload: body });
const list = async (agent: Agent) => MedicationListSchema.parse((await agent.call({ method: 'GET', url: `/api/v1/patients/${pid}/medications` })).json()).items;

describe('medications (FR-MED-1, FR-MED-4)', () => {
  it('adds, lists, edits and deletes with an audit row for each', async () => {
    const created = MedicationSaveResponseSchema.parse((await add(a, med)).json());
    expect(created.medication).toMatchObject({ name: 'ยาลดความดัน', perDose: 1, rounds: ['morning', 'noon'] });
    const patch = await a.call({ method: 'PATCH', url: `/api/v1/medications/${created.medication.id}`, headers: idem(), payload: { perDose: 2 } });
    const edited = MedicationSaveResponseSchema.parse(patch.json()).medication;
    expect([edited.perDose, edited.name]).toEqual([2, 'ยาลดความดัน']);
    expect((await list(a)).map((m) => [m.id, m.perDose])).toEqual([[edited.id, 2]]);
    const del = await a.call({ method: 'DELETE', url: `/api/v1/medications/${edited.id}`, headers: idem() });
    expect(del.json()).toEqual({ ok: true });
    expect(await list(a)).toEqual([]);
    const actions = (await h.db.select().from(auditLog).where(eq(auditLog.actorId, a.id))).map((x) => x.action);
    expect(actions).toEqual(expect.arrayContaining(['medication.create', 'medication.update', 'medication.delete']));
  });

  it('keeps rounds that already started on the old meds after an edit (BRD 4.1)', async () => {
    const created = MedicationSaveResponseSchema.parse((await add(a, med)).json()).medication;
    h.clock.set(D, '12:10');
    await a.call({ method: 'PATCH', url: `/api/v1/medications/${created.id}`, headers: idem(), payload: { perDose: 3 } });
    const t = TodayResponseSchema.parse((await a.call({ method: 'GET', url: `/api/v1/patients/${pid}/today` })).json());
    expect(t.rounds.map((r) => [r.round, r.pills])).toEqual([['morning', 1], ['noon', 1]]);
    h.clock.set('2026-12-07', '07:00');
    const next = TodayResponseSchema.parse((await a.call({ method: 'GET', url: `/api/v1/patients/${pid}/today` })).json());
    expect(next.rounds.map((r) => [r.round, r.pills])).toEqual([['morning', 3], ['noon', 3]]);
  });

  it('validates the body (rounds not empty, unique, per dose 1–4)', async () => {
    expect((await add(a, { ...med, rounds: [] })).statusCode).toBe(400);
    expect((await add(a, { ...med, rounds: ['noon', 'noon'] })).statusCode).toBe(400);
    expect((await add(a, { ...med, perDose: 5 })).statusCode).toBe(400);
  });
});

describe('slot limits (FR-MED-3)', () => {
  it('warns above 6 pills in a slot and refuses above 8', async () => {
    await add(a, { ...med, perDose: 4, rounds: ['noon'] });
    const crowded = MedicationSaveResponseSchema.parse((await add(a, { ...med, perDose: 3, rounds: ['noon'] })).json());
    expect(crowded.crowdedRounds).toEqual(['noon']);
    const over = await add(a, { ...med, perDose: 2, rounds: ['noon'] });
    expect([over.statusCode, over.json().error.code, over.json().error.details]).toEqual([400, 'SLOT_OVERFILLED', { rounds: ['noon'] }]);
    expect(await list(a)).toHaveLength(2);
  });

  it('checks an edit against the other meds, not against the row it replaces', async () => {
    const big = MedicationSaveResponseSchema.parse((await add(a, { ...med, perDose: 4, rounds: ['noon'] })).json()).medication;
    await add(a, { ...med, perDose: 4, rounds: ['noon'] });
    const res = await a.call({ method: 'PATCH', url: `/api/v1/medications/${big.id}`, headers: idem(), payload: { perDose: 4, name: 'ใหม่' } });
    expect(res.statusCode).toBe(200);
  });
});

describe('medication permissions (BRD 9.4)', () => {
  it('lets patients read but not edit, and hides other teams’ meds', async () => {
    const created = MedicationSaveResponseSchema.parse((await add(a, med)).json()).medication;
    const patient = await registerAgent(h.app);
    await addMember(h.db, pid, patient.id, 'patient');
    expect(await list(patient)).toHaveLength(1);
    expect((await add(patient, med)).json().error.code).toBe('FORBIDDEN');
    const stranger = await registerAgent(h.app);
    const res = await stranger.call({ method: 'PATCH', url: `/api/v1/medications/${created.id}`, headers: idem(), payload: { perDose: 2 } });
    expect([res.statusCode, res.json().error.code]).toEqual([404, 'NOT_FOUND']);
    expect((await stranger.call({ method: 'GET', url: `/api/v1/patients/${pid}/medications` })).statusCode).toBe(404);
  });
});
