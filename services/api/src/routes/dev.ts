/** GET /dev/outbox (BRD 9.3): messages the log notifier kept, newest last. Development only; 404 elsewhere. */
import type { FastifyPluginAsync } from 'fastify';
import type { Deps } from '../deps';

export const devRoutes = (deps: Deps): FastifyPluginAsync => async (app) => {
  if (deps.env.NODE_ENV !== 'development') return;
  app.get('/dev/outbox', async () => ({ entries: deps.outbox.outbox }));
};
