import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SettingsSchema, TodayResponseSchema } from '@yajai/contract';
import { addMedication, addMember, createPatient, idem, registerAgent, startHarness, type Agent, type Harness } from './harness';

let h: Harness;
let a: Agent;
let pid: string;
const D = '2026-12-06';
const later = { morning: '07:00', noon: '12:30', evening: '18:30', bedtime: '21:30' };

beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });
beforeEach(async () => {
  h.clock.set(D, '12:10');
  a = await registerAgent(h.app);
  pid = await createPatient(a);
  await addMedication(h.db, pid, ['morning', 'noon', 'evening']);
});

const patch = (agent: Agent, payload: object) =>
  agent.call({ method: 'PATCH', url: `/api/v1/patients/${pid}/settings`, headers: idem(), payload });
const today = async () => TodayResponseSchema.parse((await a.call({ method: 'GET', url: `/api/v1/patients/${pid}/today` })).json());

describe('settings (FR-SET-2, FR-SET-3)', () => {
  it('reads the defaults and saves the notification options', async () => {
    const res = await patch(a, { escalation: { group: 45, hideDrugNames: false, nightStart: '21:30' } });
    expect(res.statusCode).toBe(200);
    const s = SettingsSchema.parse((await a.call({ method: 'GET', url: `/api/v1/patients/${pid}/settings` })).json());
    expect(s.escalation).toMatchObject({ group: 45, hideDrugNames: false, nightStart: '21:30', caregiver: 20 });
  });

  it('applies new round times from the next round that has not started (FR-SET-2)', async () => {
    const res = await patch(a, { schedule: later });
    expect(SettingsSchema.parse(res.json()).schedule).toEqual(later);
    const t = await today();
    expect(t.rounds.map((r) => [r.round, r.steps[0]?.time])).toEqual([['morning', '08:00'], ['noon', '12:00'], ['evening', '18:30']]);
    expect(t.patient.schedule).toEqual(later);
  });

  it('refuses invalid times, including a squeeze against a round already started (BRD Q15)', async () => {
    const bad = await patch(a, { schedule: { ...later, noon: '07:30' } });
    expect([bad.statusCode, bad.json().error.code]).toEqual([400, 'SCHEDULE_INVALID']);
    const squeeze = await patch(a, { schedule: { morning: '06:00', noon: '10:00', evening: '12:30', bedtime: '21:00' } });
    expect(squeeze.json().error.details).toEqual({ problems: [{ round: 'evening', kind: 'gap' }] });
  });

  it('rejects ladder minutes the app may not change and group delays outside 20/30/45', async () => {
    expect((await patch(a, { escalation: { caregiver: 5 } })).statusCode).toBe(400);
    expect((await patch(a, { escalation: { group: 25 } })).statusCode).toBe(400);
  });

  it('is caregiver only (BRD 9.4)', async () => {
    const patient = await registerAgent(h.app);
    await addMember(h.db, pid, patient.id, 'patient');
    expect((await patch(patient, { escalation: { group: 20 } })).json().error.code).toBe('FORBIDDEN');
    expect((await patch(patient, { schedule: later })).json().error.code).toBe('FORBIDDEN');
  });
});
