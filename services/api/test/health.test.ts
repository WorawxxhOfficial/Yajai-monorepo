import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiErrorBodySchema } from '@yajai/contract';
import { startHarness, type Harness } from './harness';

let h: Harness;
beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });

describe('health (FR-OPS-3)', () => {
  it('answers /healthz when the database is up', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, db: 'up' });
  });

  it('answers /readyz once every migration is applied', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, migrations: 'current' });
  });
});

describe('errors and request ids (BRD 9.1, NFR-10)', () => {
  it('answers unknown routes with the contract error shape', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/api/v1/nope' });
    expect(res.statusCode).toBe(404);
    expect(ApiErrorBodySchema.parse(res.json()).error.code).toBe('NOT_FOUND');
  });

  it('returns a request id, keeping a sane one from the proxy', async () => {
    const mine = await h.app.inject({ method: 'GET', url: '/healthz', headers: { 'x-request-id': 'abc12345-proxy' } });
    expect(mine.headers['x-request-id']).toBe('abc12345-proxy');
    const odd = await h.app.inject({ method: 'GET', url: '/healthz', headers: { 'x-request-id': 'bad id <script>' } });
    expect(odd.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('maps malformed JSON to VALIDATION_FAILED', async () => {
    const res = await h.app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { 'content-type': 'application/json' }, payload: '{nope' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
  });
});
