/**
 * POST /line/webhook (FR-LINE-4, BRD 9.3): checks `X-Line-Signature` over the raw body, answers 200 at once and
 * handles the events after. No session. Off (404) when no channel secret is set.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { LineWebhookBodySchema } from '@yajai/contract';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { handleLineEvents } from '../services/lineWebhook';

/** HMAC-SHA256 of the raw body with the channel secret, base64, compared in constant time. */
export function lineSignatureValid(secret: string, raw: Buffer, header: unknown): boolean {
  if (typeof header !== 'string' || header.length === 0 || header.length > 200) return false;
  const want = createHmac('sha256', secret).update(raw).digest();
  const given = Buffer.from(header, 'base64');
  return given.length === want.length && timingSafeEqual(given, want);
}

export const lineWebhookRoutes = (deps: Deps): FastifyPluginAsync => async (app) => {
  // the signature covers the exact bytes LINE sent, so this route reads the body unparsed
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => { done(null, body); });

  app.post('/line/webhook', async (req, reply) => {
    const secret = deps.env.LINE_CHANNEL_SECRET;
    if (!secret) throw new AppError('NOT_FOUND');
    const raw = req.body;
    if (!Buffer.isBuffer(raw) || !lineSignatureValid(secret, raw, req.headers['x-line-signature'])) throw new AppError('UNAUTHENTICATED');
    let json: unknown;
    try {
      json = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new AppError('VALIDATION_FAILED');
    }
    const body = LineWebhookBodySchema.safeParse(json);
    if (!body.success) throw new AppError('VALIDATION_FAILED');
    const log = req.log;
    deps.background.run(log, 'LINE webhook', () => handleLineEvents(deps, body.data.events, log));
    return reply.status(200).send({ ok: true });
  });
};
