import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PasswordResetLinkSchema } from '@yajai/contract';
import { upsertLineLink } from '../src/db/repositories/line';
import { exportPatient } from '../src/services/export';
import { addMedication, addMember, createPatient, idem, registerAgent, startHarness, type Agent, type Harness } from './harness';

let h: Harness;
let nongA: Agent;
let khunB: Agent;
let emailB: string;
let pid: string;

beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });
beforeEach(async () => {
  nongA = await registerAgent(h.app, 'น้องเอ');
  emailB = `${randomUUID()}@yajai.test`;
  khunB = await registerAgent(h.app, 'คุณบี', emailB);
  pid = await createPatient(nongA, { healthNote: 'แพ้ยา' });
  await addMember(h.db, pid, khunB.id, 'caregiver');
});

const request = (email: string) => h.app.inject({ method: 'POST', url: '/api/v1/auth/password-reset/request', payload: { email } });
const reset = (token: string, password = 'new horse battery') => h.app.inject({ method: 'POST', url: '/api/v1/auth/password-reset', payload: { token, password } });
const login = (password: string) => h.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: emailB, password } });
const tokenOf = (url: string) => url.split('/#/reset/')[1] ?? '';
const lineTo = (to: string) => h.outbox.outbox.filter((e) => e.kind === 'line_push' && e.to === to).map((e) => JSON.stringify(e.kind === 'line_push' ? e.messages : ''));

describe('forgotten password over LINE (FR-AUTH-4)', () => {
  it('sends a one-time link to the linked LINE; the new password works and old sessions end', async () => {
    const lineId = `U${randomUUID()}`;
    await upsertLineLink(h.db, { ownerType: 'user', ownerId: khunB.id, lineUserId: lineId, at: h.clock.now() });
    expect((await request(emailB)).statusCode).toBe(200);
    const [msg] = lineTo(lineId);
    const url = /https:\/\/yajai\.test\/#\/reset\/[\w-]+/.exec(msg ?? '')?.[0] ?? '';
    expect(url).not.toBe('');
    expect((await reset(tokenOf(url))).statusCode).toBe(200);
    expect((await khunB.call({ method: 'GET', url: '/api/v1/auth/me' })).statusCode).toBe(401);
    expect((await login('correct horse')).statusCode).toBe(401);
    expect((await login('new horse battery')).statusCode).toBe(200);
    expect((await reset(tokenOf(url), 'third horse battery')).json().error.code).toBe('RESET_LINK_INVALID');
  });

  it('answers the same for unknown or unlinked emails, and sends at most 3 an hour', async () => {
    expect((await request('nobody@yajai.test')).statusCode).toBe(200);
    expect((await request(emailB)).statusCode).toBe(200);
    const lineId = `U${randomUUID()}`;
    await upsertLineLink(h.db, { ownerType: 'user', ownerId: khunB.id, lineUserId: lineId, at: h.clock.now() });
    for (let i = 0; i < 5; i++) await request(emailB);
    expect(lineTo(lineId)).toHaveLength(3);
  });
});

describe('a teammate makes a reset link (FR-AUTH-4)', () => {
  const make = (a: Agent, userId: string) => a.call({ method: 'POST', url: `/api/v1/patients/${pid}/members/${userId}/password-reset` });

  it('a caregiver makes a link for another member; it expires after 60 minutes', async () => {
    const res = await make(nongA, khunB.id);
    expect(res.statusCode, res.body).toBe(201);
    const link = PasswordResetLinkSchema.parse(res.json());
    h.clock.advance(60 * 60_000 + 1);
    expect((await reset(tokenOf(link.url))).json().error.code).toBe('RESET_LINK_INVALID');
    const fresh = PasswordResetLinkSchema.parse((await make(nongA, khunB.id)).json());
    expect((await reset(tokenOf(fresh.url))).statusCode).toBe(200);
  });

  it('not for oneself, not by the patient role, not for strangers', async () => {
    expect((await make(nongA, nongA.id)).statusCode).toBe(403);
    const yai = await registerAgent(h.app, 'คุณยาย');
    await addMember(h.db, pid, yai.id, 'patient');
    expect((await make(yai, khunB.id)).statusCode).toBe(403);
    const stranger = await registerAgent(h.app);
    expect((await make(nongA, stranger.id)).statusCode).toBe(404);
  });
});

describe('export-patient (FR-OPS-2)', () => {
  it('has the decrypted health note, members, meds and history', async () => {
    await addMedication(h.db, pid, ['noon']);
    await nongA.call({ method: 'POST', url: `/api/v1/patients/${pid}/rounds/2026-12-06/noon/confirm`, headers: idem(), payload: {} });
    const data = await exportPatient(h.db, h.deps.cipher, pid, h.clock.now());
    expect(data?.patient).toMatchObject({ id: pid, healthNote: 'แพ้ยา' });
    expect(JSON.stringify(data)).not.toContain('healthNoteEnc');
    expect(data).toMatchObject({ members: expect.arrayContaining([expect.objectContaining({ name: 'คุณบี', role: 'caregiver' })]) });
    expect(data?.rounds.length).toBe(1);
    expect(data?.activity.map((a) => a.action)).toContain('round.confirm');
    expect(await exportPatient(h.db, h.deps.cipher, randomUUID(), h.clock.now())).toBeNull();
  });
});
