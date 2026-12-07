/**
 * Integration test harness (BRD 7.1 D8): a real Postgres in WASM (PGlite) running the same migrations
 * as production, the real Fastify app, and a clock the test controls.
 */
import { PGlite } from '@electric-sql/pglite';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { randomUUID } from 'node:crypto';
import { SESSION_COOKIE } from '@yajai/contract';
import { at } from '@yajai/domain';
import { buildApp } from '../src/app';
import type { Clock } from '../src/clock';
import type { Deps } from '../src/deps';
import { Background } from '../src/background';
import { DeviceWake } from '../src/deviceWake';
import { LogNotifier } from '../src/notify/logNotifier';
import { fieldCipher } from '../src/crypto';
import { healthChecks, MIGRATIONS_DIR, type Db } from '../src/db/client';
import * as schema from '../src/db/schema';
import { parseEnv } from '../src/env';
import { provisionDevice, type DeviceCredentials } from '../src/services/provisioning';
import { DeviceSim, type SimOptions, type SimTransport } from '../scripts/device-sim';

const KEY = Buffer.alloc(32, 7).toString('base64');

export const TEST_ENV = parseEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  DATABASE_URL: 'postgres://unused:unused@localhost:5432/unused',
  PUBLIC_URL: 'https://yajai.test',
  SESSION_SECRET: KEY,
  DATA_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
  OPERATOR_EMAILS: 'operator@yajai.test',
  LINE_CHANNEL_SECRET: 'line-test-secret',
  LINE_BOT_BASIC_ID: '@yajai-test',
});

/** A clock tests move by hand. Starts at 12:22 Thai time on Sunday 6 Dec 2026. */
export class TestClock implements Clock {
  current = at('2026-12-06', '12:22');
  now = () => new Date(this.current);
  set(date: string, hhmm: string) { this.current = at(date, hhmm); }
  advance(ms: number) { this.current = new Date(this.current.getTime() + ms); }
}

export interface Harness {
  app: FastifyInstance;
  db: Db;
  clock: TestClock;
  pg: PGlite;
  deviceWake: DeviceWake;
  outbox: LogNotifier;
  deps: Deps;
  close: () => Promise<void>;
}

export async function startHarness(): Promise<Harness> {
  const pg = new PGlite();
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  const clock = new TestClock();
  const database = { db, ...healthChecks(db), close: () => pg.close() };
  const deviceWake = new DeviceWake();
  const outbox = new LogNotifier(clock.now);
  const deps: Deps = { env: TEST_ENV, database, clock, cipher: fieldCipher(TEST_ENV.DATA_ENCRYPTION_KEY), deviceWake, notifier: outbox, outbox, background: new Background(), google: null };
  const app = await buildApp(deps);
  return { app, db, clock, pg, deviceWake, outbox, deps, close: async () => { await app.close(); await pg.close(); } };
}

/** A signed-in user: `call` sends requests with their session cookie. */
export interface Agent {
  id: string;
  cookie: string;
  call: (opts: InjectOptions) => Promise<LightMyRequestResponse>;
}

const sessionCookie = (res: LightMyRequestResponse) => {
  const c = res.cookies.find((x) => x.name === SESSION_COOKIE);
  if (!c) throw new Error(`no session cookie in response ${res.statusCode}: ${res.body}`);
  return c.value;
};

export async function registerAgent(app: FastifyInstance, name = 'น้องเอ', email = `${randomUUID()}@yajai.test`): Promise<Agent> {
  const res = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email, password: 'correct horse', displayName: name } });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode} ${res.body}`);
  const cookie = sessionCookie(res);
  const id = (res.json() as { id: string }).id;
  return { id, cookie, call: (opts) => app.inject({ ...opts, cookies: { ...opts.cookies, [SESSION_COOKIE]: cookie } }) };
}

export const idem = () => ({ 'idempotency-key': randomUUID() });

/** Test fixture: medications are created through the API from phase 2; here they go straight in. */
export async function addMedication(
  db: Db, patientId: string, rounds: (typeof schema.roundKey.enumValues)[number][], perDose = 1, createdAt = at('2026-12-06', '07:00'),
) {
  await db.insert(schema.medications).values({ patientId, name: 'ยาทดสอบ', perDose, rounds, food: 'after', createdAt, updatedAt: createdAt });
}

/** Test fixture: add a user to a patient with a role without going through an invite link. */
export async function addMember(db: Db, patientId: string, userId: string, role: 'patient' | 'caregiver') {
  await db.insert(schema.patientMembers).values({ patientId, userId, role });
}

export async function createPatient(agent: Agent, body: Record<string, unknown> = {}): Promise<string> {
  const res = await agent.call({ method: 'POST', url: '/api/v1/patients', payload: { displayName: 'คุณยายมาลี', consent: true, ...body } });
  if (res.statusCode !== 201) throw new Error(`create patient failed: ${res.statusCode} ${res.body}`);
  return (res.json() as { id: string }).id;
}

/** The device simulator talking to this app through `app.inject` (no network). */
export const injectTransport = (app: FastifyInstance): SimTransport => async (method, url, auth, payload) => {
  const res = await app.inject({ method, url, headers: { authorization: auth }, ...(payload === undefined ? {} : { payload: payload as object }) });
  return { status: res.statusCode, body: res.json() };
};

/** A new device row and a simulator for it, booted (config fetched) and online (status sent). */
export async function startDevice(h: Harness, opts: Partial<SimOptions> = {}): Promise<{ sim: DeviceSim; creds: DeviceCredentials }> {
  const creds = await provisionDevice(h.db, h.clock.now());
  const sim = new DeviceSim({ deviceId: creds.deviceId, secret: creds.secret, transport: injectTransport(h.app), now: h.clock.now, ...opts });
  await sim.boot();
  await sim.sendStatus();
  return { sim, creds };
}
