/**
 * A small client for the public API, for operator scripts that run against a live server (seed, smoke).
 * Keeps the session cookie, sends an idempotency key with every change and parses answers with the contract.
 */
import { randomUUID } from 'node:crypto';
import { API_PREFIX, IDEMPOTENCY_HEADER, SESSION_COOKIE } from '@yajai/contract';
import type { z } from 'zod';

export class ScriptClient {
  private cookie = '';
  constructor(private readonly base: string) {}

  /** One API call; answers the status and JSON body, keeping the session cookie. */
  async call(method: string, path: string, body?: unknown): Promise<{ status: number; json: unknown }> {
    const res = await fetch(`${this.base.replace(/\/$/, '')}${API_PREFIX}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...(method === 'GET' ? {} : { [IDEMPOTENCY_HEADER]: randomUUID() }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
    if (set) this.cookie = set.split(';')[0] ?? '';
    return { status: res.status, json: await res.json() };
  }

  /** A call that must succeed; its body parsed with `schema`. */
  async ok<S extends z.ZodType>(schema: S, method: string, path: string, body?: unknown): Promise<z.infer<S>> {
    const r = await this.call(method, path, body);
    if (r.status >= 300) throw new Error(`${method} ${path} answered ${r.status}: ${JSON.stringify(r.json)}`);
    return schema.parse(r.json);
  }
}
