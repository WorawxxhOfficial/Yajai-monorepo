/**
 * Smoke test of a running server (BRD 12.2), run inside the api container by `scripts/smoke.sh`:
 * health → register → create patient → pair a simulated device → one round goes off and is confirmed → clean up.
 * The round is scheduled 2 minutes ahead, so a run takes about 3 minutes. It leaves only the throwaway account
 * (`smoke-…@smoke.invalid`) and an unpaired simulated device.
 *
 *   node --import tsx scripts/smoke.ts            (SMOKE_URL defaults to http://localhost:3000)
 */
import { randomUUID } from 'node:crypto';
import {
  HealthResponseSchema, MedicationSaveResponseSchema, MeSchema, OkSchema, PairingSchema, PatientSchema, ROUND_KEYS,
  RoundActionResponseSchema, RoundDetailResponseSchema, ScheduleSchema, type ClockTime, type Schedule,
} from '@yajai/contract';
import { addMinutes, dateKey, fmtTime } from '@yajai/domain';
import { z } from 'zod';
import { systemClock } from '../src/clock';
import { openPostgres } from '../src/db/client';
import { parseEnv } from '../src/env';
import { provisionDevice } from '../src/services/provisioning';
import { ScriptClient } from './apiClient';
import { DeviceSim, httpTransport } from './device-sim';

const ROUND_WAIT_MS = 4 * 60_000;
const step = (text: string) => process.stdout.write(`✓ ${text}\n`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Four rounds 4 hours apart, the first `lead` minutes from now, sorted into morning…bedtime (Thai time). */
function scheduleFrom(now: Date, lead: number): { schedule: Schedule; first: ClockTime } {
  const times = [0, 4, 8, 12].map((h) => fmtTime(addMinutes(now, lead + h * 60)));
  const first = times[0] ?? fmtTime(now);
  const sorted = [...times].sort();
  const schedule = ScheduleSchema.parse(Object.fromEntries(ROUND_KEYS.map((r, i) => [r, sorted[i] ?? first])));
  return { schedule, first };
}

async function waitFor<T>(what: string, ms: number, probe: () => Promise<T | null>): Promise<T> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const v = await probe();
    if (v !== null) return v;
    await sleep(3000);
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function main(): Promise<void> {
  const base = z.object({ SMOKE_URL: z.url().default('http://localhost:3000') }).parse(process.env).SMOKE_URL;
  const env = parseEnv(process.env);
  const healthRes = await fetch(`${base}/healthz`);
  HealthResponseSchema.parse(await healthRes.json());
  step('health: API and database up');

  const api = new ScriptClient(base);
  const me = await api.ok(MeSchema, 'POST', '/auth/register', {
    email: `smoke-${randomUUID()}@smoke.invalid`, password: randomUUID(), displayName: 'smoke test',
  });
  step(`registered ${me.email ?? me.id}`);

  const now = systemClock.now();
  const { schedule, first } = scheduleFrom(now, 2);
  const patient = await api.ok(PatientSchema, 'POST', '/patients', { displayName: 'smoke patient', consent: true, schedule });
  await api.ok(MedicationSaveResponseSchema, 'POST', `/patients/${patient.id}/medications`, {
    name: 'smoke', perDose: 1, rounds: [...ROUND_KEYS], food: 'none',
  });
  step(`patient created, first round at ${first}`);

  const database = await openPostgres(env.DATABASE_URL);
  const creds = await provisionDevice(database.db, now).finally(() => database.close());
  const sim = new DeviceSim({ deviceId: creds.deviceId, secret: creds.secret, transport: httpTransport(base), now: () => new Date(), autoPress: true });
  await sim.boot();
  await sim.sendStatus();
  const pairing = await api.ok(PairingSchema, 'POST', '/devices/claim', { deviceId: creds.deviceId, claimCode: creds.claimCode, patientId: patient.id });
  await sim.poll(5);
  await waitFor('pairing', 30_000, async () => {
    const p = await api.ok(PairingSchema, 'GET', `/pairing/${pairing.id}`);
    return p.status === 'confirmed' ? p : null;
  });
  step(`device ${creds.deviceId} paired through the simulator`);

  const round = ROUND_KEYS.find((r) => schedule[r] === first) ?? 'morning';
  const date = dateKey(addMinutes(now, 2));
  const path = `/patients/${patient.id}/rounds/${date}/${round}`;
  const alerting = await waitFor('the round to start', ROUND_WAIT_MS, async () => {
    await sim.poll(0);
    const d = await api.ok(RoundDetailResponseSchema, 'GET', path);
    return d.round.state === 'alerting' && d.round.steps.some((s) => s.kind === 'device' && s.fired) ? d.round : null;
  });
  step(`round ${round} ${date} is alerting (${alerting.pills} pill)`);

  const done = await api.ok(RoundActionResponseSchema, 'POST', `${path}/confirm`, {});
  if (done.round.state !== 'confirmed') throw new Error(`round ended as ${done.round.state}`);
  step('caregiver confirmed the round');

  await api.ok(OkSchema, 'DELETE', `/patients/${patient.id}`, { confirmName: patient.displayName });
  step('cleaned up: patient deleted, device unpaired');
  process.stdout.write('SMOKE OK\n');
}

main().catch((err: unknown) => {
  process.stderr.write(`SMOKE FAILED: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
