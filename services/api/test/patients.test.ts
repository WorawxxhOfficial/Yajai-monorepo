import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { PatientListSchema, PatientSchema } from '@yajai/contract';
import { patients } from '../src/db/schema';
import { addMember, createPatient, registerAgent, startHarness, type Harness } from './harness';

let h: Harness;
beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });

describe('POST /patients (FR-ONB-1, FR-ONB-2)', () => {
  it('creates a patient with the default schedule and makes the creator a caregiver', async () => {
    const a = await registerAgent(h.app);
    const res = await a.call({ method: 'POST', url: '/api/v1/patients', payload: { displayName: 'คุณยายมาลี', age: 78, consent: true } });
    expect(res.statusCode).toBe(201);
    const p = PatientSchema.parse(res.json());
    expect(p).toMatchObject({ displayName: 'คุณยายมาลี', initial: 'ม', age: 78, myRole: 'caregiver', device: null });
    expect(p.schedule).toEqual({ morning: '08:00', noon: '12:00', evening: '18:00', bedtime: '21:00' });
  });

  it('requires consent', async () => {
    const a = await registerAgent(h.app);
    const res = await a.call({ method: 'POST', url: '/api/v1/patients', payload: { displayName: 'x', consent: false } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
  });

  it('refuses a schedule out of order or closer than 60 minutes (FR-SET-2)', async () => {
    const a = await registerAgent(h.app);
    const res = await a.call({
      method: 'POST', url: '/api/v1/patients',
      payload: { displayName: 'x', consent: true, schedule: { morning: '08:00', noon: '08:30', evening: '18:00', bedtime: '21:00' } },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatchObject({ code: 'SCHEDULE_INVALID', details: { problems: [{ round: 'noon', kind: 'gap' }] } });
  });

  it('encrypts the health note at rest and shows it only to caregivers (NFR-8)', async () => {
    const a = await registerAgent(h.app);
    const id = await createPatient(a, { healthNote: 'ความดันสูง · แพ้เพนิซิลลิน' });
    const [row] = await h.db.select().from(patients).where(eq(patients.id, id));
    expect(row.healthNoteEnc).not.toContain('ความดัน');
    const list = PatientListSchema.parse((await a.call({ method: 'GET', url: '/api/v1/patients' })).json());
    expect(list.items[0].healthNote).toBe('ความดันสูง · แพ้เพนิซิลลิน');
    const self = await registerAgent(h.app, 'คุณยาย');
    await addMember(h.db, id, self.id, 'patient');
    const mine = PatientListSchema.parse((await self.call({ method: 'GET', url: '/api/v1/patients' })).json());
    expect(mine.items[0]).toMatchObject({ myRole: 'patient', healthNote: null });
  });
});

describe('GET /patients (FR-ONB-5)', () => {
  it('lists only patients the user is a member of', async () => {
    const a = await registerAgent(h.app);
    const b = await registerAgent(h.app);
    h.clock.set('2026-12-06', '09:00');
    await createPatient(a, { displayName: 'คุณยายมาลี' });
    h.clock.set('2026-12-06', '09:05');
    await createPatient(a, { displayName: 'คุณตาสมชาย' });
    await createPatient(b, { displayName: 'คนอื่น' });
    const list = PatientListSchema.parse((await a.call({ method: 'GET', url: '/api/v1/patients' })).json());
    expect(list.items.map((p) => p.displayName)).toEqual(['คุณยายมาลี', 'คุณตาสมชาย']);
  });

  it('needs a session', async () => {
    expect((await h.app.inject({ method: 'GET', url: '/api/v1/patients' })).statusCode).toBe(401);
  });
});
