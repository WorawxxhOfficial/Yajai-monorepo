import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { SESSION_COOKIE } from '@yajai/contract';
import { addMinutes } from '@yajai/domain';
import { users } from '../src/db/schema';
import { registerAgent, startHarness, type Harness } from './harness';

let h: Harness;
beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });

const post = (url: string, payload: unknown) => h.app.inject({ method: 'POST', url: `/api/v1${url}`, payload: payload as object });
const login = (email: string, password: string) => post('/auth/login', { email, password });

describe('register (FR-AUTH-1)', () => {
  it('creates the account, stores an argon2id hash and starts a session', async () => {
    const res = await post('/auth/register', { email: 'Nong.A@Example.com', password: 'correct horse', displayName: 'น้องเอ' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ email: 'nong.a@example.com', displayName: 'น้องเอ', lineLinked: false, isOperator: false });
    const [row] = await h.db.select().from(users).where(eq(users.email, 'nong.a@example.com'));
    expect(row.passwordHash).toMatch(/^\$argon2id\$/);
    expect(row.passwordHash).not.toContain('correct horse');
  });

  it('sets an HttpOnly, Secure, SameSite=Lax cookie for 30 days (FR-AUTH-3)', async () => {
    const res = await post('/auth/register', { email: 'cookie@yajai.test', password: 'correct horse', displayName: 'x' });
    const c = res.cookies.find((x) => x.name === SESSION_COOKIE);
    expect(c).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: 30 * 24 * 3600 });
  });

  it('refuses short passwords and taken emails', async () => {
    const short = await post('/auth/register', { email: 'short@yajai.test', password: '1234567', displayName: 'x' });
    expect(short.statusCode).toBe(400);
    expect(short.json().error.code).toBe('VALIDATION_FAILED');
    await post('/auth/register', { email: 'taken@yajai.test', password: 'correct horse', displayName: 'x' });
    const again = await post('/auth/register', { email: 'TAKEN@yajai.test', password: 'correct horse', displayName: 'y' });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('EMAIL_TAKEN');
  });

  it('marks operators from OPERATOR_EMAILS', async () => {
    const res = await post('/auth/register', { email: 'operator@yajai.test', password: 'correct horse', displayName: 'op' });
    expect(res.json().isOperator).toBe(true);
  });
});

describe('login (FR-AUTH-1)', () => {
  beforeAll(async () => { await post('/auth/register', { email: 'malee@yajai.test', password: 'correct horse', displayName: 'b' }); });

  it('logs in with the right password', async () => {
    const res = await login('malee@yajai.test', 'correct horse');
    expect(res.statusCode).toBe(200);
    expect(res.cookies.some((c) => c.name === SESSION_COOKIE)).toBe(true);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const wrong = await login('malee@yajai.test', 'wrong password');
    const unknown = await login('nobody@yajai.test', 'wrong password');
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual(unknown.json());
    expect(wrong.json().error.code).toBe('INVALID_CREDENTIALS');
  });

  it('locks the email for 15 minutes after 5 failures in 15 minutes, even for the right password', async () => {
    h.clock.set('2026-12-06', '09:00');
    for (let i = 0; i < 5; i++) expect((await login('lock@yajai.test', 'nope')).statusCode).toBe(401);
    await post('/auth/register', { email: 'lock@yajai.test', password: 'correct horse', displayName: 'l' });
    h.clock.set('2026-12-06', '09:14');
    const locked = await login('lock@yajai.test', 'correct horse');
    expect(locked.statusCode).toBe(429);
    expect(locked.json().error.code).toBe('ACCOUNT_LOCKED');
    h.clock.set('2026-12-06', '09:15');
    expect((await login('lock@yajai.test', 'correct horse')).statusCode).toBe(200);
  });
});

describe('sessions (FR-AUTH-3)', () => {
  it('needs a session for /auth/me', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/api/v1/auth/me' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHENTICATED');
  });

  it('ends the session immediately on logout', async () => {
    const a = await registerAgent(h.app);
    expect((await a.call({ method: 'GET', url: '/api/v1/auth/me' })).statusCode).toBe(200);
    const out = await a.call({ method: 'POST', url: '/api/v1/auth/logout' });
    expect(out.statusCode).toBe(200);
    expect((await a.call({ method: 'GET', url: '/api/v1/auth/me' })).statusCode).toBe(401);
  });

  it('expires after 30 days without use and renews on use', async () => {
    h.clock.set('2026-12-06', '10:00');
    const a = await registerAgent(h.app);
    h.clock.current = (addMinutes(h.clock.now(), 29 * 24 * 60));
    expect((await a.call({ method: 'GET', url: '/api/v1/auth/me' })).statusCode).toBe(200);
    h.clock.current = (addMinutes(h.clock.now(), 29 * 24 * 60));
    expect((await a.call({ method: 'GET', url: '/api/v1/auth/me' })).statusCode).toBe(200);
    h.clock.current = (addMinutes(h.clock.now(), 31 * 24 * 60));
    expect((await a.call({ method: 'GET', url: '/api/v1/auth/me' })).statusCode).toBe(401);
  });

  it('rejects a made-up cookie', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/api/v1/auth/me', cookies: { [SESSION_COOKIE]: 'made-up' } });
    expect(res.statusCode).toBe(401);
  });
});
