import { describe, expect, it } from 'vitest';
import { GOOGLE_TOKEN_URL, GoogleLoginError, LiveGoogleOidc, pkceChallenge, type FetchFn } from './google';

const config = { clientId: 'client-1', clientSecret: 'secret-1', redirectUri: 'https://yajai.test/api/v1/auth/google/callback' };
const flow = { state: 's'.repeat(43), nonce: 'n'.repeat(43), verifier: 'v'.repeat(43) };
const now = new Date('2026-12-06T05:00:00Z');
const exp = now.getTime() / 1000 + 600;

const jwt = (claims: Record<string, unknown>) =>
  `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
const good = { iss: 'https://accounts.google.com', aud: 'client-1', sub: 'g-1', exp, nonce: flow.nonce, email: 'Wan@Gmail.com', email_verified: true, name: ' วรรณ ' };

function fakeFetch(status: number, body: string): { fetch: FetchFn; sent: { url: string; body: string }[] } {
  const sent: { url: string; body: string }[] = [];
  return { sent, fetch: async (url, init) => { sent.push({ url, body: init.body }); return { status, text: async () => body }; } };
}

describe('LiveGoogleOidc (FR-AUTH-2)', () => {
  it('builds an auth URL with PKCE S256, state and nonce', () => {
    const url = new URL(new LiveGoogleOidc(config, fakeFetch(200, '').fetch).authUrl(flow));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'client-1', redirect_uri: config.redirectUri, response_type: 'code', scope: 'openid email profile',
      state: flow.state, nonce: flow.nonce, code_challenge: pkceChallenge(flow.verifier), code_challenge_method: 'S256',
    });
  });

  it('exchanges the code with the verifier and returns the verified identity', async () => {
    const f = fakeFetch(200, JSON.stringify({ id_token: jwt(good) }));
    const id = await new LiveGoogleOidc(config, f.fetch).exchange('code-1', flow, now);
    expect(id).toEqual({ sub: 'g-1', email: 'wan@gmail.com', name: 'วรรณ' });
    expect(f.sent[0]?.url).toBe(GOOGLE_TOKEN_URL);
    expect(Object.fromEntries(new URLSearchParams(f.sent[0]?.body))).toMatchObject({
      code: 'code-1', code_verifier: flow.verifier, grant_type: 'authorization_code', client_secret: 'secret-1',
    });
  });

  it('drops an unverified email and falls back to a name', async () => {
    const f = fakeFetch(200, JSON.stringify({ id_token: jwt({ ...good, email_verified: false, name: undefined }) }));
    expect(await new LiveGoogleOidc(config, f.fetch).exchange('c', flow, now)).toEqual({ sub: 'g-1', email: null, name: 'ผู้ใช้ Google' });
  });

  it.each([
    ['wrong issuer', { ...good, iss: 'https://evil.example' }],
    ['wrong audience', { ...good, aud: 'other' }],
    ['expired', { ...good, exp: now.getTime() / 1000 }],
    ['wrong nonce', { ...good, nonce: 'x' }],
    ['no sub', { ...good, sub: undefined }],
  ])('refuses an ID token with %s', async (_why, claims) => {
    const f = fakeFetch(200, JSON.stringify({ id_token: jwt(claims) }));
    await expect(new LiveGoogleOidc(config, f.fetch).exchange('c', flow, now)).rejects.toBeInstanceOf(GoogleLoginError);
  });

  it.each([
    [400, '{"error":"invalid_grant"}'],
    [200, 'not json'],
    [200, '{"access_token":"a"}'],
    [200, '{"id_token":"no-dots"}'],
    [200, '{"id_token":"a.!!!.b"}'],
  ])('refuses token answer %i %s', async (status, body) => {
    await expect(new LiveGoogleOidc(config, fakeFetch(status, body).fetch).exchange('c', flow, now)).rejects.toBeInstanceOf(GoogleLoginError);
  });
});
