/** Liveness and readiness (FR-OPS-3). No login required. */
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { HealthResponseSchema, ReadyResponseSchema } from '@yajai/contract';
import type { Deps } from '../deps';
import { AppError } from '../errors';

export const healthRoutes = (deps: Deps): FastifyPluginAsyncZod => async (app) => {
  app.get('/healthz', { schema: { response: { 200: HealthResponseSchema } } }, async () => {
    await deps.database.ping();
    return { ok: true as const, db: 'up' as const };
  });

  app.get('/readyz', { schema: { response: { 200: ReadyResponseSchema } } }, async () => {
    if (!(await deps.database.migrationsCurrent())) throw new AppError('INTERNAL', { reason: 'migrations pending' });
    return { ok: true as const, migrations: 'current' as const };
  });
};
