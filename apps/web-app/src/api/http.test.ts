import { describe, expect, it } from 'vitest';
import { IDEMPOTENCY_HEADER } from '@yajai/contract';
import { ApiError } from './client';
import { HttpApiClient } from './http';

const ME = { id: '0b8a5a52-31d4-4c4a-9e29-3f0d2c1f5a11', email: 'a@b.co', displayName: 'เอ', lineLinked: false, isOperator: false };

function fake(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return new Response(text, { status, headers: { 'content-type': 'application/json' } });
  };
  return { client: new HttpApiClient('/api/v1', fetchFn), calls };
}

const rejection = async (p: Promise<unknown>): Promise<ApiError> => {
  const err = await p.then(() => null, (e: unknown) => e);
  if (!(err instanceof ApiError)) throw new Error(`expected ApiError, got ${String(err)}`);
  return err;
};

describe('HttpApiClient', () => {
  it('parses a good answer with the contract schema and sends same-origin cookies', async () => {
    const { client, calls } = fake(200, ME);
    await expect(client.me()).resolves.toEqual(ME);
    expect(calls[0].url).toBe('/api/v1/auth/me');
    expect(calls[0].init.credentials).toBe('same-origin');
  });

  it('turns an error body into an ApiError with the contract code, status and details', async () => {
    const { client } = fake(409, { error: { code: 'ROUND_ALREADY_CLOSED', message: 'ปิดแล้ว', details: { x: 1 } } });
    const err = await rejection(client.me());
    expect([err.code, err.status, err.message, err.details]).toEqual(['ROUND_ALREADY_CLOSED', 409, 'ปิดแล้ว', { x: 1 }]);
  });

  it('reports a non-JSON error page and a malformed answer as INTERNAL', async () => {
    expect((await rejection(fake(502, '<html>bad gateway</html>').client.me())).code).toBe('INTERNAL');
    const bad = await rejection(fake(200, { id: 'not-a-uuid' }).client.me());
    expect([bad.code, bad.status]).toEqual(['INTERNAL', 200]);
  });

  it('reports a network failure as status 0', async () => {
    const client = new HttpApiClient('/api/v1', async () => { throw new TypeError('Failed to fetch'); });
    const err = await rejection(client.listPatients());
    expect([err.code, err.status]).toEqual(['INTERNAL', 0]);
  });

  it('sends the idempotency key and an empty JSON body on confirm', async () => {
    const { client, calls } = fake(400, { error: { code: 'VALIDATION_FAILED', message: 'x', details: {} } });
    await rejection(client.confirm('0b8a5a52-31d4-4c4a-9e29-3f0d2c1f5a11', '2026-12-06', 'noon', 'key-1'));
    expect(calls[0].url).toBe('/api/v1/patients/0b8a5a52-31d4-4c4a-9e29-3f0d2c1f5a11/rounds/2026-12-06/noon/confirm');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.body).toBe('{}');
    expect(new Headers(calls[0].init.headers).get(IDEMPOTENCY_HEADER)).toBe('key-1');
  });

  it('sends skip with its reason, and PATCH/DELETE with the key', async () => {
    const pid = '0b8a5a52-31d4-4c4a-9e29-3f0d2c1f5a11';
    const { client, calls } = fake(400, { error: { code: 'VALIDATION_FAILED', message: 'x', details: {} } });
    await rejection(client.skip(pid, '2026-12-06', 'noon', 'doctor', 'k1'));
    await rejection(client.updateMedication(pid, { name: 'ก', perDose: 1, rounds: ['noon'], food: 'after' }, 'k2'));
    await rejection(client.removeMember(pid, pid, 'k3'));
    expect(calls.map((c) => [c.init.method, c.url.replace(pid, 'P').replace(pid, 'U'), new Headers(c.init.headers).get(IDEMPOTENCY_HEADER)])).toEqual([
      ['POST', '/api/v1/patients/P/rounds/2026-12-06/noon/skip', 'k1'],
      ['PATCH', '/api/v1/medications/P', 'k2'],
      ['DELETE', '/api/v1/patients/P/members/U', 'k3'],
    ]);
    expect(calls[0].init.body).toBe('{"reason":"doctor"}');
  });

  it('downloads the CSV as a blob and asks for text/csv', async () => {
    const calls: RequestInit[] = [];
    const client = new HttpApiClient('/api/v1', async (_url, init) => {
      calls.push(init ?? {});
      return new Response('a,b', { status: 200, headers: { 'content-type': 'text/csv' } });
    });
    const blob = await client.historyCsv('p', '2026-12-01', '2026-12-07');
    expect(await blob.text()).toBe('a,b');
    expect(new Headers(calls[0]?.headers).get('accept')).toBe('text/csv');
  });

  it('encodes the activity cursor', async () => {
    const { client, calls } = fake(200, { items: [], nextCursor: null });
    await client.activity('p', 'a+b/c');
    expect(calls[0].url).toBe('/api/v1/patients/p/activity?cursor=a%2Bb%2Fc');
  });
});
