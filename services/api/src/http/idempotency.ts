/**
 * Idempotent state changes (BRD 9.1, FR-D2-4): the handler runs in one transaction together with the
 * Idempotency-Key row. A retry with the same key and body gets the stored answer; the same key with a
 * different request is refused. Failed requests roll back, so their key can be used again.
 */
import { createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { IDEMPOTENCY_HEADER, UuidSchema } from '@yajai/contract';
import type { Db } from '../db/client';
import { claimIdempotencyKey, storeIdempotentResponse } from '../db/repositories/idempotency';
import type { Deps } from '../deps';
import { AppError } from '../errors';

function idempotencyKey(req: FastifyRequest): string {
  const raw = req.headers[IDEMPOTENCY_HEADER];
  const parsed = UuidSchema.safeParse(raw);
  if (!parsed.success) throw new AppError('IDEMPOTENCY_KEY_REQUIRED');
  return parsed.data;
}

const hashRequest = (req: FastifyRequest) =>
  createHash('sha256').update(`${req.method} ${req.url}\n${JSON.stringify(req.body ?? null)}`).digest('hex');

/** Run `run` once per Idempotency-Key; `statusCode` is the success status the route answers with. */
export async function idempotent<T>(
  deps: Deps, req: FastifyRequest, userId: string, statusCode: number, run: (tx: Db) => Promise<T>,
): Promise<T> {
  const key = idempotencyKey(req);
  const route = req.routeOptions.url ?? req.url;
  return deps.database.db.transaction(async (tx) => {
    const claim = await claimIdempotencyKey(tx, { key, userId, route, requestHash: hashRequest(req) });
    if (claim.kind === 'mismatch') throw new AppError('IDEMPOTENCY_KEY_REUSED');
    // the stored body is what this same handler returned earlier for this key; the route schema re-checks it
    if (claim.kind === 'replay') return claim.response as T;
    const body = await run(tx);
    await storeIdempotentResponse(tx, { key, userId }, statusCode, body);
    return body;
  });
}
