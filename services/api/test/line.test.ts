import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { LineStatusSchema, LinkCodeResponseSchema, PatientListSchema, type PostbackAction, type PostbackData } from '@yajai/contract';
import { buildApp } from '../src/app';
import { roundRecords } from '../src/db/schema';
import { parseEnv } from '../src/env';
import { decodePostback, encodePostback } from '../src/notify/postback';
import { Worker } from '../src/worker';
import {
  addMedication, addMember, createPatient, idem, registerAgent, startHarness, TEST_ENV, type Agent, type Harness,
} from './harness';

let h: Harness;
let nongA: Agent;
let yai: Agent;
let pid: string;
let n = 0;
const D = '2026-12-06';
/** Fresh LINE ids per test: a LINE account links to one owner, a group to one patient. */
let U: { care: string; yai: string; stranger: string; other: string; group: string };

beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });
beforeEach(async () => {
  n++;
  U = { care: `Ucare${n}`, yai: `Uyai${n}`, stranger: `Ustranger${n}`, other: `Uother${n}`, group: `Cgroup${n}` };
  h.clock.set(D, '11:00');
  nongA = await registerAgent(h.app, 'น้องเอ');
  yai = await registerAgent(h.app, 'คุณยาย');
  pid = await createPatient(nongA);
  await addMember(h.db, pid, yai.id, 'patient');
  await addMedication(h.db, pid, ['noon'], 2);
});

const sign = (body: string, secret = 'line-test-secret') => createHmac('sha256', secret).update(body).digest('base64');

type Src = { type: 'user'; userId: string } | { type: 'group'; groupId: string; userId?: string };
const user = (userId: string): Src => ({ type: 'user', userId });
const inGroup = (userId?: string): Src => ({ type: 'group', groupId: U.group, ...(userId ? { userId } : {}) });

/** Send events as LINE would, wait for the background handling, return the texts replied. */
async function webhook(events: object[]): Promise<string[]> {
  const before = h.outbox.outbox.length;
  const body = JSON.stringify({ destination: 'Ubot', events });
  const res = await h.app.inject({
    method: 'POST', url: '/line/webhook', headers: { 'content-type': 'application/json', 'x-line-signature': sign(body) }, payload: body,
  });
  expect(res.statusCode).toBe(200);
  await h.deps.background.drain();
  return h.outbox.outbox.slice(before).flatMap((e) => (e.kind === 'line_reply' ? e.messages.map((m) => JSON.stringify(m)) : []));
}
let token = 0;
const ev = (type: string, source: Src, extra: object = {}) => ({ type, timestamp: 1, source, replyToken: `r${++token}`, ...extra });
const say = (source: Src, text: string) => webhook([ev('message', source, { message: { type: 'text', id: '1', text } })]);
const press = (source: Src, data: string) => webhook([ev('postback', source, { postback: { data } })]);

const code = async (a: Agent, purpose?: 'patient' | 'group') => {
  const res = purpose
    ? await a.call({ method: 'POST', url: `/api/v1/patients/${pid}/line/link-code`, payload: { purpose } })
    : await a.call({ method: 'POST', url: '/api/v1/me/line/link-code' });
  expect(res.statusCode).toBe(201);
  return LinkCodeResponseSchema.parse(res.json());
};
const status = async (a: Agent = nongA) => LineStatusSchema.parse((await a.call({ method: 'GET', url: `/api/v1/patients/${pid}/line` })).json());

async function linkAll() {
  await say(user(U.care), (await code(nongA)).code);
  await say(user(U.yai), (await code(nongA, 'patient')).code);
  await say(inGroup(U.care), (await code(nongA, 'group')).instruction);
}

/** The signed data of a button the bot sent to `to`. */
function button(to: string, action: PostbackAction): string {
  for (const e of [...h.outbox.outbox].reverse()) {
    if (e.kind !== 'line_push' || e.to !== to) continue;
    for (const m of JSON.stringify(e.messages).matchAll(/"data":"([^"]+)"/g)) {
      const raw = m[1] ?? '';
      const d = decodePostback(h.deps.env.postbackKey, raw, h.clock.now());
      if (d.ok && d.data.a === action) return raw;
    }
  }
  throw new Error(`no ${action} button sent to ${to}`);
}
const signed = (d: Omit<PostbackData, 'x'>, x = Math.floor(h.clock.now().getTime() / 1000) + 3600) => encodePostback(h.deps.env.postbackKey, { ...d, x });
const record = async () => (await h.db.select().from(roundRecords).where(and(eq(roundRecords.patientId, pid), eq(roundRecords.date, D), eq(roundRecords.round, 'noon'))))[0];
const tick = (hhmm: string) => { h.clock.set(D, hhmm); return new Worker(h.deps, h.app.log).tick(); };

describe('webhook signature (FR-LINE-4)', () => {
  it('refuses a bad signature with 401 and handles nothing', async () => {
    const body = JSON.stringify({ events: [ev('follow', user(U.care))] });
    const before = h.outbox.outbox.length;
    const res = await h.app.inject({ method: 'POST', url: '/line/webhook', headers: { 'content-type': 'application/json', 'x-line-signature': sign(body, 'wrong') }, payload: body });
    expect(res.statusCode).toBe(401);
    const missing = await h.app.inject({ method: 'POST', url: '/line/webhook', headers: { 'content-type': 'application/json' }, payload: body });
    expect(missing.statusCode).toBe(401);
    await h.deps.background.drain();
    expect(h.outbox.outbox.length).toBe(before);
  });

  it('answers the verify call (no events) and greets a new friend', async () => {
    expect(await webhook([])).toEqual([]);
    expect((await webhook([ev('follow', user(U.care))])).join()).toContain('รหัส 6 หลัก');
  });

  it('skips an event of an unknown shape and still handles the rest', async () => {
    const replies = await webhook([{ type: 'follow' }, ev('follow', user(U.care))]);
    expect(replies).toHaveLength(1);
  });
});

describe('linking (FR-LINE-1…3, FR-LINE-7)', () => {
  it('links a caregiver’s own LINE with a one-time 6-digit code', async () => {
    const c = await code(nongA);
    expect(c.code).toMatch(/^\d{6}$/);
    expect(c.botBasicId).toBe('@yajai-test');
    expect((await say(user(U.care), c.code)).join()).toContain('น้องเอ');
    expect((await status()).meLinked).toBe(true);
    expect((await nongA.call({ method: 'GET', url: '/api/v1/auth/me' })).json()).toMatchObject({ lineLinked: true });
    const members = (await nongA.call({ method: 'GET', url: `/api/v1/patients/${pid}/members` })).json() as { items: { isMe: boolean; lineLinked: boolean }[] };
    expect(members.items.map((x) => [x.isMe, x.lineLinked])).toEqual(expect.arrayContaining([[true, true], [false, false]]));
    expect((await say(user(U.other), c.code)).join()).toContain('ไม่ถูกต้องหรือหมดอายุ');
  });

  it('refuses a code after 10 minutes', async () => {
    const c = await code(nongA);
    h.clock.advance(10 * 60_000 + 1);
    expect((await say(user(U.care), c.code)).join()).toContain('หมดอายุ');
    expect((await status()).meLinked).toBe(false);
  });

  it('links the patient’s own LINE and a care group, one group per patient', async () => {
    await linkAll();
    expect(await status()).toMatchObject({ meLinked: true, patientLinked: true, groupLinked: true });
    const list = PatientListSchema.parse((await nongA.call({ method: 'GET', url: '/api/v1/patients' })).json());
    expect(list.items.find((x) => x.id === pid)?.lineGroupName).toBe('กลุ่ม LINE');
    const otherPatient = await createPatient(nongA, { displayName: 'คุณตา' });
    const res = await nongA.call({ method: 'POST', url: `/api/v1/patients/${otherPatient}/line/link-code`, payload: { purpose: 'group' } });
    const c = LinkCodeResponseSchema.parse(res.json());
    expect(c.instruction).toBe(`ผูก ${c.code}`);
    expect((await say(inGroup(U.care), c.instruction)).join()).toContain('ผู้ใช้ยาคนอื่น');
  });

  it('does not take a private code typed in a group, or a group code typed in a private chat', async () => {
    const c = await code(nongA, 'group');
    expect(await say(user(U.care), c.code)).toEqual([expect.stringContaining('ไม่ถูกต้อง')]);
    expect(await say(inGroup(U.care), c.code)).toEqual([]); // a group needs "ผูก"
  });

  it('lets only caregivers issue patient and group codes (BRD 9.4)', async () => {
    const res = await yai.call({ method: 'POST', url: `/api/v1/patients/${pid}/line/link-code`, payload: { purpose: 'group' } });
    expect(res.statusCode).toBe(403);
    const stranger = await registerAgent(h.app);
    const hidden = await stranger.call({ method: 'POST', url: `/api/v1/patients/${pid}/line/link-code`, payload: { purpose: 'group' } });
    expect(hidden.statusCode).toBe(404);
  });

  it('forgets a link when the user blocks the bot or the bot leaves the group', async () => {
    await linkAll();
    await webhook([ev('unfollow', user(U.care)), ev('leave', inGroup())]);
    expect(await status()).toMatchObject({ meLinked: false, groupLinked: false, patientLinked: true });
  });

  it('unlinks the care group from the app', async () => {
    await linkAll();
    const res = await nongA.call({ method: 'DELETE', url: `/api/v1/patients/${pid}/line/group`, headers: idem() });
    expect(res.statusCode).toBe(200);
    expect((await status()).groupLinked).toBe(false);
  });
});

describe('buttons in a private chat (FR-LINE-5, FR-LINE-6)', () => {
  beforeEach(linkAll);

  it('confirms from the caregiver reminder, recorded as LINE by that caregiver', async () => {
    await tick('12:20');
    expect((await press(user(U.care), button(U.care, 'confirm'))).join()).toContain('บันทึกแล้ว');
    expect(await record()).toMatchObject({ outcome: 'confirmed', via: 'line_private', byUserId: nongA.id, byLineUserId: U.care });
    expect((await press(user(U.care), button(U.care, 'confirm'))).join()).toContain('รอบนี้ปิดแล้ว');
  });

  it('snoozes 15 minutes for a caregiver and 10 for the patient (BRD 4.4)', async () => {
    await tick('12:20');
    expect((await press(user(U.yai), button(U.yai, 'snooze'))).join()).toContain('10 นาที');
    expect((await press(user(U.care), button(U.care, 'snooze'))).join()).toContain('15 นาที');
    expect((await record())?.snoozes.map((s) => [s.role, s.minutes])).toEqual([['patient', 10], ['caregiver', 15]]);
  });

  it('asks why before skipping, then records the reason', async () => {
    await tick('12:20');
    const why = (await press(user(U.care), button(U.care, 'skip'))).join();
    expect(why).toContain('quickReply');
    const data = /"data":"([^"]+)"/.exec(why)?.[1] ?? '';
    expect((await press(user(U.care), data)).join()).toContain('ข้ามรอบนี้');
    expect(await record()).toMatchObject({ outcome: 'skipped', via: 'line_private' });
  });

  it('does not let the patient confirm or skip (BRD 9.4)', async () => {
    await tick('12:20');
    const d = signed({ a: 'confirm', p: pid, d: D, r: 'noon' });
    expect((await press(user(U.yai), d)).join()).toContain('ไม่มีสิทธิ์');
    expect((await record())?.outcome ?? null).toBeNull(); // a refusal leaves no record
  });

  it('ignores forged data, says when a button expired, and asks an unknown LINE to link', async () => {
    await tick('12:20');
    const good = button(U.care, 'confirm');
    expect(await press(user(U.care), `${good.slice(0, -2)}xx`)).toEqual([]);
    expect((await press(user(U.care), signed({ a: 'confirm', p: pid, d: D, r: 'noon' }, 1))).join()).toContain('หมดอายุ');
    expect((await press(user(U.stranger), good)).join()).toContain('ยังไม่ได้ผูก');
    expect((await record())?.outcome ?? null).toBeNull(); // a refusal leaves no record
  });

  it('acknowledges an urgent alert (BRD 4.6)', async () => {
    h.clock.set('2026-12-07', '14:01');
    await new Worker(h.deps, h.app.log).tick();
    expect((await press(user(U.care), button(U.care, 'urgent_ack'))).join()).toContain('หยุดแจ้งด่วน');
    const today = (await nongA.call({ method: 'GET', url: `/api/v1/patients/${pid}/today` })).json() as { urgent: unknown };
    expect(today.urgent).toBeNull();
  });
});

describe('claims in the care group (BRD 4.5)', () => {
  beforeEach(linkAll);

  it('first press takes the round; only that person confirms; others are told', async () => {
    await tick('12:30');
    expect((await press(inGroup(U.stranger), button(U.group, 'group_confirm'))).join()).toContain('ก่อน');
    expect((await press(inGroup(U.stranger), button(U.group, 'claim_call'))).join()).toContain('รับเรื่องแล้ว');
    expect((await press(inGroup(U.other), button(U.group, 'claim_visit'))).join()).toContain('มีคนรับเรื่องนี้แล้ว');
    expect((await press(inGroup(U.other), button(U.group, 'group_confirm'))).join()).toContain('มีคนรับเรื่องนี้แล้ว');
    expect((await press(inGroup(U.stranger), button(U.group, 'group_confirm'))).join()).toContain('บันทึกแล้ว');
    expect(await record()).toMatchObject({ outcome: 'confirmed', via: 'line_group', byLineUserId: U.stranger, byUserId: null });
  });

  it('lets a caregiver confirm in the group without a claim', async () => {
    await tick('12:30');
    expect((await press(inGroup(U.care), button(U.group, 'group_confirm'))).join()).toContain('บันทึกแล้ว');
    expect(await record()).toMatchObject({ outcome: 'confirmed', via: 'line_group', byUserId: nongA.id });
  });

  it('refuses a group button pressed in another group', async () => {
    await tick('12:30');
    const res = await press({ type: 'group', groupId: 'Celsewhere', userId: U.stranger }, button(U.group, 'claim_call'));
    expect(res.join()).toContain('ไม่มีสิทธิ์');
  });
});

describe('/dev/outbox (BRD 9.3)', () => {
  it('is 404 outside development', async () => {
    expect((await h.app.inject({ method: 'GET', url: '/dev/outbox' })).statusCode).toBe(404);
    const prod = await buildApp({ ...h.deps, env: parseEnv({ ...envSource(), NODE_ENV: 'production', LINE_MODE: 'log', POSTBACK_SIGNING_KEY: KEY, VAPID_PUBLIC_KEY: 'p', VAPID_PRIVATE_KEY: 'k', VAPID_SUBJECT: 'mailto:a@b.c' }) });
    expect((await prod.inject({ method: 'GET', url: '/dev/outbox' })).statusCode).toBe(404);
    await prod.close();
  });

  it('lists what was sent in development', async () => {
    const dev = await buildApp({ ...h.deps, env: parseEnv({ ...envSource(), NODE_ENV: 'development' }) });
    const res = await dev.inject({ method: 'GET', url: '/dev/outbox' });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json().entries)).toBe(true);
    await dev.close();
  });
});

const KEY = Buffer.alloc(32, 3).toString('base64');
const envSource = () => ({
  DATABASE_URL: TEST_ENV.DATABASE_URL, PUBLIC_URL: TEST_ENV.PUBLIC_URL, SESSION_SECRET: TEST_ENV.SESSION_SECRET,
  DATA_ENCRYPTION_KEY: TEST_ENV.DATA_ENCRYPTION_KEY, LOG_LEVEL: 'silent',
});

describe('Web Push subscriptions (FR-PUSH)', () => {
  it('saves and removes a subscription; the key endpoint is 404 without VAPID keys', async () => {
    const sub = { endpoint: 'https://push.test/abc', keys: { p256dh: 'p', auth: 'a' } };
    expect((await nongA.call({ method: 'POST', url: '/api/v1/push/subscriptions', headers: idem(), payload: sub })).statusCode).toBe(200);
    expect((await nongA.call({ method: 'DELETE', url: '/api/v1/push/subscriptions', headers: idem(), payload: { endpoint: sub.endpoint } })).statusCode).toBe(200);
    expect((await nongA.call({ method: 'GET', url: '/api/v1/push/vapid-key' })).statusCode).toBe(404);
    expect((await h.app.inject({ method: 'POST', url: '/api/v1/push/subscriptions', headers: idem(), payload: sub })).statusCode).toBe(401);
  });
});
