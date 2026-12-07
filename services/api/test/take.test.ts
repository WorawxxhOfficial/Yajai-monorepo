import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { RefillResponseSchema } from '@yajai/contract';
import { roundRecords } from '../src/db/schema';
import type { DeviceSim } from '../scripts/device-sim';
import {
  addMedication, addMember, createPatient, idem, registerAgent, startDevice, startHarness, type Agent, type Harness,
} from './harness';

let h: Harness;
let nongA: Agent;
let yai: Agent;
let pid: string;
let sim: DeviceSim;
const D = '2026-12-06';
const NEXT = '2026-12-07';

beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });

/** A patient with one morning medication, a paired device and a full tray from tomorrow. */
beforeEach(async () => {
  h.clock.set(D, '12:22');
  nongA = await registerAgent(h.app, 'น้องเอ');
  yai = await registerAgent(h.app, 'คุณยาย');
  pid = await createPatient(nongA);
  await addMember(h.db, pid, yai.id, 'patient');
  await addMedication(h.db, pid, ['morning']);
  const device = await startDevice(h, { autoPress: true, autoRefill: true });
  sim = device.sim;
  await nongA.call({ method: 'POST', url: '/api/v1/devices/claim', payload: { deviceId: device.creds.deviceId, claimCode: device.creds.claimCode, patientId: pid } });
  await sim.poll();
  const step = async (s: string) => RefillResponseSchema.parse((await nongA.call({ method: 'POST', url: `/api/v1/patients/${pid}/refill/${s}`, headers: idem(), payload: {} })).json()).session;
  let s = await step('start');
  await sim.poll();
  while (s && s.index < s.plan.length - 1) { s = await step('next'); await sim.poll(); }
  await step('finish');
  await sim.poll();
});

const take = (a: Agent, date = NEXT, round = 'morning') =>
  a.call({ method: 'POST', url: `/api/v1/patients/${pid}/rounds/${date}/${round}/take`, headers: idem(), payload: {} });
const record = async () =>
  (await h.db.select().from(roundRecords).where(and(eq(roundRecords.patientId, pid), eq(roundRecords.date, NEXT), eq(roundRecords.round, 'morning'))))[0];

describe('POST .../take (FR-P-1, FR-P-2)', () => {
  it('tells the device to dispense; the round is taken when the device reports it', async () => {
    h.clock.set(NEXT, '08:05');
    await sim.sendStatus();
    const res = await take(yai);
    expect(res.statusCode, res.body).toBe(200);
    expect((await record())?.outcome ?? null).toBeNull(); // nothing recorded until the pills leave
    const cmds = await sim.poll();
    expect(cmds.map((c) => c.type)).toEqual(['dispense']);
    expect(await record()).toMatchObject({ outcome: 'on_time', via: 'device' });
  });

  it('opens 30 minutes before the round, not earlier', async () => {
    h.clock.set(NEXT, '07:29');
    await sim.sendStatus();
    expect((await take(yai)).json().error.code).toBe('ROUND_NOT_OPEN');
    h.clock.set(NEXT, '07:30');
    await sim.sendStatus();
    expect((await take(yai)).statusCode).toBe(200);
  });

  it('is for the patient only (BRD 9.4)', async () => {
    h.clock.set(NEXT, '08:00');
    expect((await take(nongA)).statusCode).toBe(403);
  });

  it('refuses when the device is offline, the round is not in the tray, or it is closed', async () => {
    h.clock.set(NEXT, '08:10'); // last status was yesterday
    expect((await take(yai)).json().error.code).toBe('DEVICE_OFFLINE');
    h.clock.set(D, '07:50'); // today morning: before the refill, so not in the tray
    expect((await take(yai, D)).json().error.code).toBe('ROUND_NOT_IN_TRAY');
    h.clock.set(NEXT, '11:30');
    await sim.sendStatus();
    expect((await take(yai)).json().error.code).toBe('ROUND_ALREADY_CLOSED');
  });

  it('says when no device is paired', async () => {
    await nongA.call({ method: 'DELETE', url: `/api/v1/patients/${pid}/device`, headers: idem() });
    h.clock.set(NEXT, '08:00');
    expect((await take(yai)).json().error.code).toBe('DEVICE_NOT_PAIRED');
  });
});
