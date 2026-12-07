import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { RefillResponseSchema, SlotsResponseSchema, TodayResponseSchema, type RefillSession } from '@yajai/contract';
import { auditLog, roundRecords } from '../src/db/schema';
import type { DeviceSim } from '../scripts/device-sim';
import {
  addMedication, addMember, createPatient, idem, registerAgent, startDevice, startHarness, type Agent, type Harness,
} from './harness';

let h: Harness;
let nongA: Agent;
let pid: string;
let sim: DeviceSim;
const D = '2026-12-06';

beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });
beforeEach(async () => {
  h.clock.set(D, '12:22');
  nongA = await registerAgent(h.app, 'น้องเอ');
  pid = await createPatient(nongA);
  await addMedication(h.db, pid, ['morning', 'noon']);
  await addMedication(h.db, pid, ['noon'], 2);
  const device = await startDevice(h, { autoPress: true });
  sim = device.sim;
  await nongA.call({ method: 'POST', url: '/api/v1/devices/claim', payload: { deviceId: device.creds.deviceId, claimCode: device.creds.claimCode, patientId: pid } });
  await sim.poll();
});

const step = async (s: string, a = nongA) => a.call({ method: 'POST', url: `/api/v1/patients/${pid}/refill/${s}`, headers: idem(), payload: {} });
const session = async (s: string): Promise<RefillSession> => {
  const res = await step(s);
  expect(res.statusCode, res.body).toBe(200);
  const { session: value } = RefillResponseSchema.parse(res.json());
  if (!value) throw new Error(`no session after ${s}`);
  return value;
};
const slots = async () => SlotsResponseSchema.parse((await nongA.call({ method: 'GET', url: `/api/v1/patients/${pid}/slots` })).json());

/** Walk the whole wizard with the device reporting each slot. */
async function fillAll(): Promise<RefillSession> {
  let s = await session('start');
  await sim.poll();
  while (s.index < s.plan.length - 1) {
    s = await session('next');
    await sim.poll();
  }
  return s;
}

describe('refill mode (FR-REF-1, FR-REF-2, BRD 4.8)', () => {
  it('goes slot by slot, waiting for the device at each one', async () => {
    const first = await session('start');
    // rounds that already started today stay empty: tomorrow morning is slot 5
    expect(first.plan[0]).toBe(5);
    expect(first).toMatchObject({ index: 0, slot: 5, date: '2026-12-07', round: 'morning', deviceReady: false, deviceOnline: true, meds: [{ name: 'ยาทดสอบ', perDose: 1 }] });
    expect((await step('next')).json().error.code).toBe('REFILL_DEVICE_NOT_READY');

    await sim.poll();
    expect(sim.slot).toBe(5);
    await sim.emit({ type: 'refill_slot_ready', payload: { slot: 5 } });
    const second = await session('next');
    expect(second).toMatchObject({ index: 1, slot: 6, deviceReady: false });
    expect((await session('back')).slot).toBe(5);
  });

  it('finishes: the cycle shows on the tray and the device gets its new pills', async () => {
    const device = await startDevice(h); // a second, unpaired device must get none of this patient's commands
    const before = sim.config?.configVersion ?? 0;
    sim.autoRefill = true;
    await fillAll();
    const { session: last } = RefillResponseSchema.parse((await nongA.call({ method: 'GET', url: `/api/v1/patients/${pid}/refill` })).json());
    expect(last?.deviceReady).toBe(true);
    expect((await step('finish')).json()).toEqual({ session: null });
    await sim.poll();
    expect(sim.refilling).toBe(false);
    expect(sim.config?.configVersion).toBeGreaterThan(before);
    expect(sim.config?.cycleStartDate).toBe(D);
    expect(sim.config?.slots.slice(4, 6)).toEqual([1, 3]);

    const tray = await slots();
    expect(tray.cycle?.startDate).toBe(D);
    expect(tray.slots[4]).toMatchObject({ slot: 5, date: '2026-12-07', round: 'morning', state: 'next', pills: 1 });
    expect(tray.slots[0]).toMatchObject({ state: 'empty', pills: 0 });
    expect(tray.scheduleChangedSinceRefill).toBe(false);
    expect(device.sim.handled).toEqual([]);
  });

  it('notices meds changed after the refill', async () => {
    sim.autoRefill = true;
    await fillAll();
    await step('finish');
    await addMedication(h.db, pid, ['morning'], 1);
    expect((await slots()).scheduleChangedSinceRefill).toBe(true);
  });

  it('cancel leaves the old cycle; start again resumes an open session', async () => {
    const a = await session('start');
    const again = await session('start');
    expect(again.plan).toEqual(a.plan);
    await sim.poll();
    expect((await step('cancel')).json()).toEqual({ session: null });
    // BRD 4.8: cancelling sends the dish home (regression: only refill_end was sent)
    expect((await sim.poll()).map((c) => c.type)).toEqual(['refill_end', 'home']);
    expect((await step('next')).json().error.code).toBe('REFILL_NOT_ACTIVE');
    expect((await slots()).cycle).toBeNull();
  });

  it('needs the device online and the refill right', async () => {
    const patientUser = await registerAgent(h.app, 'คุณยาย');
    await addMember(h.db, pid, patientUser.id, 'patient');
    expect((await step('start', patientUser)).statusCode).toBe(403);
    h.clock.set(D, '12:30');
    expect((await step('start')).json().error.code).toBe('DEVICE_OFFLINE');
  });
});

describe('dispensed events (BRD 4.2, FR-D1-2)', () => {
  beforeEach(async () => {
    sim.autoRefill = true;
    await fillAll();
    await step('finish');
    await sim.poll();
  });

  const record = async (date: string, round: 'morning' | 'noon') =>
    (await h.db.select().from(roundRecords).where(and(eq(roundRecords.patientId, pid), eq(roundRecords.date, date), eq(roundRecords.round, round))))[0];

  it('marks the round taken by the device and lowers the stock', async () => {
    h.clock.set('2026-12-07', '08:03');
    await sim.sendStatus();
    const slot = await sim.dispense('2026-12-07', 'morning', true);
    expect(slot).toBe(5);
    expect(await record('2026-12-07', 'morning')).toMatchObject({ outcome: 'on_time', via: 'device' });
    const today = TodayResponseSchema.parse((await nongA.call({ method: 'GET', url: `/api/v1/patients/${pid}/today` })).json());
    expect(today.rounds.find((r) => r.round === 'morning')?.state).toBe('on_time');
    expect(today.stock).toMatchObject({ low: false, refillDueDate: '2026-12-12' });
  });

  it('records but does not apply a dispense for a round that already closed', async () => {
    h.clock.set('2026-12-07', '12:30');
    await sim.dispense('2026-12-07', 'morning', false);
    expect((await record('2026-12-07', 'morning'))?.outcome ?? null).not.toBe('on_time');
    const actions = (await h.db.select().from(auditLog).where(eq(auditLog.targetId, `${pid}/2026-12-07_morning`))).map((a) => a.action);
    expect(actions).toEqual(['device.dispensed_refused']);
  });

  it('settings changes make the device fetch its config again', async () => {
    const before = sim.config?.configVersion ?? 0;
    const res = await nongA.call({ method: 'PATCH', url: `/api/v1/patients/${pid}/settings`, headers: idem(), payload: { escalation: { nightStart: '21:30' } } });
    expect(res.statusCode, res.body).toBe(200);
    await sim.sendStatus();
    expect(sim.config?.configVersion).toBeGreaterThan(before);
  });
});

describe('two caregivers at once', () => {
  // PGlite runs one transaction at a time, so this checks the outcome; the row lock guards real Postgres
  it('starting together gives both the same session', async () => {
    const khunB = await registerAgent(h.app, 'คุณบี');
    await addMember(h.db, pid, khunB.id, 'caregiver');
    const [a, b] = await Promise.all([step('start'), step('start', khunB)]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(a.json().session.plan).toEqual(b.json().session.plan);
  });
});
