/** Web Push subscriptions (FR-PUSH-1…3, BRD 9.2). */
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { OkSchema, PushSubscriptionBodySchema, PushUnsubscribeBodySchema, VapidKeyResponseSchema } from '@yajai/contract';
import { deleteSubscription, upsertSubscription } from '../db/repositories/push';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { idempotent } from '../http/idempotency';
import { requireUser } from '../http/session';

export const pushRoutes = (deps: Deps): FastifyPluginAsyncZod => async (app) => {
  /** 404 when push keys are not set (allowed outside production): the app hides "เปิดการแจ้งเตือน". */
  app.get('/push/vapid-key', { schema: { response: { 200: VapidKeyResponseSchema } } }, async (req) => {
    await requireUser(deps, req);
    if (!deps.env.vapid) throw new AppError('NOT_FOUND');
    return { publicKey: deps.env.vapid.publicKey };
  });

  app.post('/push/subscriptions', { schema: { body: PushSubscriptionBodySchema, response: { 200: OkSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    const ua = req.headers['user-agent'];
    return idempotent(deps, req, user.id, 200, async (tx) => {
      await upsertSubscription(tx, {
        userId: user.id, endpoint: req.body.endpoint, p256dh: req.body.keys.p256dh, auth: req.body.keys.auth,
        userAgent: typeof ua === 'string' ? ua.slice(0, 200) : null,
      });
      return { ok: true as const };
    });
  });

  app.delete('/push/subscriptions', { schema: { body: PushUnsubscribeBodySchema, response: { 200: OkSchema } } }, async (req) => {
    const user = await requireUser(deps, req);
    return idempotent(deps, req, user.id, 200, async (tx) => {
      await deleteSubscription(tx, user.id, req.body.endpoint);
      return { ok: true as const };
    });
  });
};
