import { Writable } from 'node:stream';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { loggerOptions, redactUrl } from './app';

describe('request logging (NFR-7)', () => {
  it('cuts invite tokens out of logged URLs', () => {
    expect(redactUrl('/api/v1/invites/abcDEF-123_x/accept')).toBe('/api/v1/invites/[redacted]/accept');
    expect(redactUrl('/api/v1/patients/p1/invites')).toBe('/api/v1/patients/p1/invites');
    expect(redactUrl('/api/v1/invites/tok?x=1')).toBe('/api/v1/invites/[redacted]?x=1');
  });

  it('applies to the request line Fastify logs', () => {
    const lines: string[] = [];
    const sink = new Writable({ write: (chunk: Buffer, _enc, done) => { lines.push(chunk.toString()); done(); } });
    const log = pino(loggerOptions('info'), sink);
    log.info({ req: { method: 'POST', url: '/api/v1/invites/SECRET-TOKEN-VALUE/accept', hostname: 'h', ip: '1.2.3.4' } }, 'incoming request');
    expect(lines.join('')).not.toContain('SECRET-TOKEN-VALUE');
    expect(lines.join('')).toContain('/api/v1/invites/[redacted]/accept');
  });
});
