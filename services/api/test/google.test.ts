import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { LightMyRequestResponse } from 'fastify';
import { SESSION_COOKIE } from '@yajai/contract';
import { users } from '../src/db/schema';
import { OIDC_COOKIE } from '../src/http/oidcFlow';
import { GoogleLoginError, type GoogleIdentity, type GoogleOidc, type OidcFlow } from '../src/oidc/google';
import { registerAgent, startHarness, type Harness } from './harness';

let h: Harness;
let identity: GoogleIdentity;
const seen: { code: string; flow: OidcFlow }[] = [];

/** Stands in for Google: hands out `identity` for code 'good' and refuses any other code. */
const fake: GoogleOidc = {
  authUrl: (f) => `https://accounts.google.test/auth?state=${f.state}`,
  exchange: async (code, flow) => {
    seen.push({ code, flow });
    if (code !== 'good') throw new GoogleLoginError('bad code');
    return identity;
  },
};

beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });
beforeEach(() => { h.deps.google = fake; identity = { sub: `g-${Math.random()}`, email: null, name: 'วรรณ' }; });

const cookieOf = (res: LightMyRequestResponse, name: string) => res.cookies.find((c) => c.name === name);

async function start() {
  const res = await h.app.inject({ method: 'GET', url: '/api/v1/auth/google/start' });
  const flow = cookieOf(res, OIDC_COOKIE);
  if (!flow) throw new Error('no flow cookie');
  return { res, flow: flow.value, state: flow.value.split('.')[0] ?? '' };
}

const callback = (query: string, flowCookie?: string) => h.app.inject({
  method: 'GET', url: `/api/v1/auth/google/callback?${query}`, cookies: flowCookie ? { [OIDC_COOKIE]: flowCookie } : {},
});

async function signIn(code = 'good') {
  const s = await start();
  return callback(`code=${code}&state=${s.state}&scope=openid`, s.flow);
}

describe('Google sign-in (FR-AUTH-2)', () => {
  it('config says whether the Google button shows; routes are 404 without GOOGLE_CLIENT_ID', async () => {
    expect((await h.app.inject({ method: 'GET', url: '/api/v1/auth/config' })).json()).toEqual({ google: true });
    h.deps.google = null;
    expect((await h.app.inject({ method: 'GET', url: '/api/v1/auth/config' })).json()).toEqual({ google: false });
    expect((await h.app.inject({ method: 'GET', url: '/api/v1/auth/google/start' })).statusCode).toBe(404);
    expect((await callback('code=good&state=x')).statusCode).toBe(404);
  });

  it('start sets a 10-minute HttpOnly flow cookie and redirects to Google with its state', async () => {
    const { res, state } = await start();
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`https://accounts.google.test/auth?state=${state}`);
    expect(cookieOf(res, OIDC_COOKIE)).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', maxAge: 600, path: '/api/v1/auth/google' });
  });

  it('a new Google account gets a user without a password and a session', async () => {
    identity = { sub: 'g-new', email: 'new.google@gmail.com', name: 'วรรณ' };
    const res = await signIn();
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('https://yajai.test/#/');
    expect(cookieOf(res, OIDC_COOKIE)?.value).toBe('');
    const session = cookieOf(res, SESSION_COOKIE);
    expect(session).toBeDefined();
    const me = await h.app.inject({ method: 'GET', url: '/api/v1/auth/me', cookies: { [SESSION_COOKIE]: session?.value ?? '' } });
    expect(me.json()).toMatchObject({ email: 'new.google@gmail.com', displayName: 'วรรณ' });
    const [row] = await h.db.select().from(users).where(eq(users.googleSub, 'g-new'));
    expect(row?.passwordHash).toBeNull();
    expect(seen.at(-1)?.flow.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('signing in again finds the same user', async () => {
    identity = { sub: 'g-again', email: null, name: 'ซ้ำ' };
    await signIn();
    await signIn();
    expect(await h.db.select().from(users).where(eq(users.googleSub, 'g-again'))).toHaveLength(1);
  });

  it('a verified email that matches a password account links to it (BRD Q33)', async () => {
    const agent = await registerAgent(h.app, 'บี', 'b.google@gmail.com');
    identity = { sub: 'g-b', email: 'b.google@gmail.com', name: 'B' };
    const res = await signIn();
    const me = await h.app.inject({ method: 'GET', url: '/api/v1/auth/me', cookies: { [SESSION_COOKIE]: cookieOf(res, SESSION_COOKIE)?.value ?? '' } });
    expect(me.json()).toMatchObject({ id: agent.id, displayName: 'บี' });
    // the same email from a different Google account is refused, not merged
    identity = { sub: 'g-b-other', email: 'b.google@gmail.com', name: 'B2' };
    const other = await signIn();
    expect(other.headers.location).toBe('https://yajai.test/#/?login=google-failed');
    expect(cookieOf(other, SESSION_COOKIE)).toBeUndefined();
  });

  it.each([
    ['a wrong state', async () => { const s = await start(); return callback(`code=good&state=${'x'.repeat(43)}`, s.flow); }],
    ['no flow cookie', async () => { const s = await start(); return callback(`code=good&state=${s.state}`); }],
    ['a malformed flow cookie', async () => callback('code=good&state=a', 'a.b')],
    ['Google answering error', async () => { const s = await start(); return callback(`error=access_denied&state=${s.state}`, s.flow); }],
    ['a code Google refuses', async () => signIn('bad')],
  ])('goes back to the app without a session on %s', async (_why, run) => {
    const res = await run();
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('https://yajai.test/#/?login=google-failed');
    expect(cookieOf(res, SESSION_COOKIE)).toBeUndefined();
  });
});
