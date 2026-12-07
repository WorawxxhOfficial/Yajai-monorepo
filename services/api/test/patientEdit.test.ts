import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { PatientSchema } from '@yajai/contract';
import { upsertLineLink } from '../src/db/repositories/line';
import { auditLog, devices, lineLinks, medications, patients } from '../src/db/schema';
import {
  addMedication, addMember, createPatient, idem, registerAgent, startDevice, startHarness, type Agent, type Harness,
} from './harness';

let h: Harness;
let nongA: Agent;
let yai: Agent;
let pid: string;

beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });
beforeEach(async () => {
  nongA = await registerAgent(h.app, 'น้องเอ');
  yai = await registerAgent(h.app, 'คุณยาย');
  pid = await createPatient(nongA, { displayName: 'คุณยายมาลี', healthNote: 'แพ้เพนิซิลลิน' });
  await addMember(h.db, pid, yai.id, 'patient');
  await addMedication(h.db, pid, ['noon']);
});

const patch = (a: Agent, payload: object) => a.call({ method: 'PATCH', url: `/api/v1/patients/${pid}`, headers: idem(), payload });
const del = (a: Agent, confirmName: string) => a.call({ method: 'DELETE', url: `/api/v1/patients/${pid}`, headers: idem(), payload: { confirmName } });

describe('GET/PATCH /patients/:id (FR-ONB-2)', () => {
  it('edits details; the health note stays hidden from the patient role', async () => {
    const res = await patch(nongA, { displayName: 'คุณยายมาลัย', age: 80, phone: null, healthNote: 'แพ้ยาแอสไพริน' });
    expect(res.statusCode, res.body).toBe(200);
    expect(PatientSchema.parse(res.json())).toMatchObject({ displayName: 'คุณยายมาลัย', initial: 'ม', age: 80, phone: null, healthNote: 'แพ้ยาแอสไพริน' });
    const seen = PatientSchema.parse((await yai.call({ method: 'GET', url: `/api/v1/patients/${pid}` })).json());
    expect(seen).toMatchObject({ displayName: 'คุณยายมาลัย', healthNote: null });
    const [audit] = await h.db.select().from(auditLog).where(eq(auditLog.action, 'patient.update'));
    expect(JSON.stringify(audit?.details)).not.toContain('แอสไพริน');
  });

  it('lets only caregivers edit (BRD 9.4)', async () => {
    expect((await patch(yai, { age: 1 })).statusCode).toBe(403);
    const stranger = await registerAgent(h.app);
    expect((await stranger.call({ method: 'GET', url: `/api/v1/patients/${pid}` })).statusCode).toBe(404);
  });
});

describe('DELETE /patients/:id (FR-SET-5)', () => {
  it('needs the name typed again, then removes everything and frees the device', async () => {
    const { creds, sim } = await startDevice(h, { autoPress: true });
    await nongA.call({ method: 'POST', url: '/api/v1/devices/claim', payload: { deviceId: creds.deviceId, claimCode: creds.claimCode, patientId: pid } });
    await sim.poll();
    await upsertLineLink(h.db, { ownerType: 'patient', ownerId: pid, lineUserId: `Ugone${pid}`, at: h.clock.now() });

    expect((await del(nongA, 'คุณยาย')).json().error.code).toBe('CONFIRM_NAME_MISMATCH');
    expect((await del(yai, 'คุณยายมาลี')).statusCode).toBe(403);
    expect((await del(nongA, ' คุณยายมาลี ')).statusCode).toBe(200);

    expect(await h.db.select().from(patients).where(eq(patients.id, pid))).toEqual([]);
    expect(await h.db.select().from(medications).where(eq(medications.patientId, pid))).toEqual([]);
    expect(await h.db.select().from(lineLinks).where(eq(lineLinks.ownerId, pid))).toEqual([]);
    const [dev] = await h.db.select().from(devices).where(eq(devices.id, creds.deviceId));
    expect(dev?.patientId).toBeNull();
    expect((await sim.poll()).map((c) => c.type)).toContain('reload_config');
    expect((await nongA.call({ method: 'GET', url: `/api/v1/patients/${pid}` })).statusCode).toBe(404);
  });
});
