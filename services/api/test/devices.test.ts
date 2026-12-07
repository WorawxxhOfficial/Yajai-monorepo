import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { DeviceConfigSchema, PairingSchema, TodayResponseSchema } from '@yajai/contract';
import { auditLog, deviceCommands, devices } from '../src/db/schema';
import { DeviceSim } from '../scripts/device-sim';
import {
  addMedication, addMember, createPatient, idem, injectTransport, registerAgent, startDevice, startHarness,
  type Agent, type Harness,
} from './harness';

let h: Harness;
let nongA: Agent;
let pid: string;
const D = '2026-12-06';

beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });
beforeEach(async () => {
  h.clock.set(D, '12:22');
  nongA = await registerAgent(h.app, 'น้องเอ');
  pid = await createPatient(nongA);
  await addMedication(h.db, pid, ['morning', 'noon']);
});

const claim = (a: Agent, deviceId: string, claimCode: string, patientId = pid) =>
  a.call({ method: 'POST', url: '/api/v1/devices/claim', payload: { deviceId, claimCode, patientId } });

/** Claim, let the device take the command and press its button. */
async function pair(sim: DeviceSim, deviceId: string, code: string, a = nongA, patientId = pid) {
  const res = await claim(a, deviceId, code, patientId);
  expect(res.statusCode).toBe(201);
  await sim.poll();
  expect(await sim.pressButton()).toBe(true);
  return PairingSchema.parse(res.json());
}

const auditActions = async (targetId: string) =>
  (await h.db.select().from(auditLog).where(eq(auditLog.targetId, targetId))).map((a) => a.action);

describe('device auth and rate limit (BRD 10)', () => {
  it('refuses a missing or wrong secret and answers an unpaired device with an empty config', async () => {
    const { creds } = await startDevice(h);
    const none = await h.app.inject({ method: 'GET', url: '/device/v1/config' });
    expect(none.statusCode).toBe(401);
    const wrong = new DeviceSim({ deviceId: creds.deviceId, secret: 'x'.repeat(43), transport: injectTransport(h.app), now: h.clock.now });
    await expect(wrong.boot()).rejects.toMatchObject({ status: 401 });

    const res = await h.app.inject({ method: 'GET', url: '/device/v1/config', headers: { authorization: `Device ${creds.deviceId}:${creds.secret}` } });
    const config = DeviceConfigSchema.parse(res.json());
    expect(config.cycleStartDate).toBeNull();
    expect(config.slots.every((n) => n === 0)).toBe(true);
  });

  it('marks the device online on status and keeps fw, slot and signal', async () => {
    const { creds } = await startDevice(h);
    const [row] = await h.db.select().from(devices).where(eq(devices.id, creds.deviceId));
    expect(row).toMatchObject({ fw: 'sim-1.0.0', slot: 0, rssi: -55, lastSeenAt: h.clock.now() });
  });
});

describe('pairing (FR-PAIR-1…4)', () => {
  it('pairs after the button press and shows the device on the patient', async () => {
    const { sim, creds } = await startDevice(h);
    const pairing = await pair(sim, creds.deviceId, creds.claimCode.toLowerCase());
    expect(sim.handled.map((c) => c.type)).toEqual(['pair_confirm']);
    const status = await nongA.call({ method: 'GET', url: `/api/v1/pairing/${pairing.id}` });
    expect(status.json()).toMatchObject({ status: 'confirmed' });

    const today = TodayResponseSchema.parse((await nongA.call({ method: 'GET', url: `/api/v1/patients/${pid}/today` })).json());
    expect(today.device).toMatchObject({ id: creds.deviceId, online: true });
    // the new config (now the patient's) is fetched on the next heartbeat
    const before = sim.config?.configVersion;
    await sim.sendStatus();
    expect(sim.config?.configVersion).toBeGreaterThan(before ?? 0);
    expect(await auditActions(pid)).toEqual(expect.arrayContaining(['device.claim', 'device.pair']));
  });

  it('expires after 60 seconds: a late press does nothing', async () => {
    const { sim, creds } = await startDevice(h);
    const res = await claim(nongA, creds.deviceId, creds.claimCode);
    await sim.poll();
    h.clock.advance(61_000);
    expect(await sim.pressButton()).toBe(false);
    const status = await nongA.call({ method: 'GET', url: `/api/v1/pairing/${PairingSchema.parse(res.json()).id}` });
    expect(status.json()).toMatchObject({ status: 'expired' });
  });

  it('records, not applies, a confirmation that arrives after the window', async () => {
    const { sim, creds } = await startDevice(h);
    const pairing = PairingSchema.parse((await claim(nongA, creds.deviceId, creds.claimCode)).json());
    h.clock.set(D, '12:24');
    await sim.emit({ type: 'pair_confirmed', payload: { pairingId: pairing.id } });
    const [row] = await h.db.select().from(devices).where(eq(devices.id, creds.deviceId));
    expect(row?.patientId).toBeNull();
    expect(await auditActions(creds.deviceId)).toEqual(['device.event_refused']);
  });

  it('locks a device for an hour after 5 wrong codes, and does not reveal unknown ids', async () => {
    const { creds } = await startDevice(h);
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await claim(nongA, creds.deviceId, 'AAAAAA')).json().error.code);
    expect(codes).toEqual(['CLAIM_CODE_INVALID', 'CLAIM_CODE_INVALID', 'CLAIM_CODE_INVALID', 'CLAIM_CODE_INVALID', 'DEVICE_LOCKED']);
    expect((await claim(nongA, creds.deviceId, creds.claimCode)).json().error.code).toBe('DEVICE_LOCKED');
    h.clock.set(D, '13:23');
    expect((await claim(nongA, creds.deviceId, creds.claimCode)).statusCode).toBe(201);
    expect((await claim(nongA, 'YJ-ZZZZ', 'AAAAAA')).json().error.code).toBe('CLAIM_CODE_INVALID');
  });

  it('refuses a device paired to someone else, and people without the pair right', async () => {
    const { sim, creds } = await startDevice(h);
    await pair(sim, creds.deviceId, creds.claimCode);
    const other = await createPatient(nongA, { displayName: 'คุณตา' });
    expect((await claim(nongA, creds.deviceId, creds.claimCode, other)).json().error.code).toBe('DEVICE_ALREADY_PAIRED');

    const patientUser = await registerAgent(h.app, 'คุณยาย');
    await addMember(h.db, pid, patientUser.id, 'patient');
    expect((await claim(patientUser, creds.deviceId, creds.claimCode)).statusCode).toBe(403);
    const stranger = await registerAgent(h.app);
    expect((await claim(stranger, creds.deviceId, creds.claimCode)).statusCode).toBe(404);
  });

  it('moves a patient to a new device and frees the old one', async () => {
    const first = await startDevice(h);
    await pair(first.sim, first.creds.deviceId, first.creds.claimCode);
    const second = await startDevice(h);
    await pair(second.sim, second.creds.deviceId, second.creds.claimCode);
    const rows = await h.db.select().from(devices).where(eq(devices.id, first.creds.deviceId));
    expect(rows[0]?.patientId).toBeNull();
  });

  it('unpairs: the device forgets the patient and reloads its config', async () => {
    const { sim, creds } = await startDevice(h);
    await pair(sim, creds.deviceId, creds.claimCode);
    const res = await nongA.call({ method: 'DELETE', url: `/api/v1/patients/${pid}/device`, headers: idem() });
    expect(res.statusCode).toBe(200);
    await sim.poll();
    expect(sim.handled.map((c) => c.type)).toEqual(['pair_confirm', 'reload_config']);
    expect((await nongA.call({ method: 'DELETE', url: `/api/v1/patients/${pid}/device`, headers: idem() })).statusCode).toBe(404);
  });
});

describe('events (BRD 10)', () => {
  it('stores each bootId + seq once, and the offline queue delivers later', async () => {
    const { sim } = await startDevice(h);
    sim.online = false;
    await sim.emit({ type: 'homed', payload: {} });
    await sim.emit({ type: 'error', payload: { code: 'JAM', message: 'motor stalled' } });
    expect(sim.queue).toHaveLength(2);
    sim.online = true;
    const copy = [...sim.queue];
    expect(await sim.flush()).toEqual({ accepted: 2, duplicates: 0 });
    sim.queue.push(...copy);
    expect(await sim.flush()).toEqual({ accepted: 0, duplicates: 2 });
  });

  it('keeps at most 200 events offline, dropping the oldest', async () => {
    const { sim } = await startDevice(h);
    sim.online = false;
    for (let i = 0; i < 205; i++) await sim.emit({ type: 'homed', payload: {} });
    expect(sim.queue).toHaveLength(200);
    expect(sim.dropped).toBe(5);
    expect(sim.queue[0]?.seq).toBe(5);
  });

  it('rejects a malformed batch', async () => {
    const { creds } = await startDevice(h);
    const res = await h.app.inject({
      method: 'POST', url: '/device/v1/events', headers: { authorization: `Device ${creds.deviceId}:${creds.secret}` },
      payload: { events: [{ type: 'dispensed', bootId: 'b', seq: -1, at: 'yesterday', payload: {} }] },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('commands and long-poll (BRD 10)', () => {
  it('wakes a waiting long-poll as soon as a command is queued', async () => {
    const { sim, creds } = await startDevice(h);
    await pair(sim, creds.deviceId, creds.claimCode);
    const started = Date.now();
    const waiting = sim.poll(25);
    await expect.poll(() => h.deviceWake.waiting).toBe(1);
    const res = await nongA.call({ method: 'POST', url: `/api/v1/patients/${pid}/device/commands`, headers: idem(), payload: { type: 'test' } });
    expect(res.statusCode).toBe(200);
    expect((await waiting).map((c) => c.type)).toEqual(['test_sound']);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('refuses app commands while the device is offline', async () => {
    const { sim, creds } = await startDevice(h);
    await pair(sim, creds.deviceId, creds.claimCode);
    h.clock.set(D, '12:26');
    const res = await nongA.call({ method: 'POST', url: `/api/v1/patients/${pid}/device/commands`, headers: idem(), payload: { type: 'home' } });
    expect(res.json().error.code).toBe('DEVICE_OFFLINE');
  });

  it('sends an unacked command again after a minute, never an expired one, and accepts a repeated ack', async () => {
    const { sim, creds } = await startDevice(h);
    await pair(sim, creds.deviceId, creds.claimCode);
    await nongA.call({ method: 'POST', url: `/api/v1/patients/${pid}/device/commands`, headers: idem(), payload: { type: 'home' } });
    const auth = { authorization: `Device ${creds.deviceId}:${creds.secret}` };
    const poll = async () => (await h.app.inject({ method: 'GET', url: '/device/v1/commands?wait=0', headers: auth })).json().commands;
    const [cmd] = await poll();
    expect(cmd.type).toBe('home');
    expect(await poll()).toEqual([]);
    h.clock.advance(61_000);
    expect((await poll()).map((c: { id: string }) => c.id)).toEqual([cmd.id]);
    h.clock.set(D, '12:28');
    expect(await poll()).toEqual([]);

    const ack = () => h.app.inject({ method: 'POST', url: `/device/v1/commands/${cmd.id}/ack`, headers: auth, payload: { result: 'error', reason: 'motor' } });
    expect((await ack()).statusCode).toBe(200);
    expect((await ack()).statusCode).toBe(200);
    const [row] = await h.db.select().from(deviceCommands).where(eq(deviceCommands.id, cmd.id));
    expect(row).toMatchObject({ result: 'error', error: 'motor' });
    expect(await auditActions(creds.deviceId)).toEqual(['device.command_failed']);
  });

  it('answers 404 to an ack for another device’s command', async () => {
    const a = await startDevice(h);
    await pair(a.sim, a.creds.deviceId, a.creds.claimCode);
    await nongA.call({ method: 'POST', url: `/api/v1/patients/${pid}/device/commands`, headers: idem(), payload: { type: 'test' } });
    const [cmd] = await h.db.select().from(deviceCommands).where(eq(deviceCommands.type, 'test_sound'));
    const b = await startDevice(h);
    const res = await h.app.inject({
      method: 'POST', url: `/device/v1/commands/${cmd?.id}/ack`, headers: { authorization: `Device ${b.creds.deviceId}:${b.creds.secret}` }, payload: { result: 'ok' },
    });
    expect(res.statusCode).toBe(404);
  });
});
