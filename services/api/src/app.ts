/** Builds the Fastify app from its dependencies. `main.ts` starts it; tests use `inject()`. */
import { randomUUID } from 'node:crypto';
import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from 'fastify-type-provider-zod';
import { API_PREFIX, DEVICE_PREFIX } from '@yajai/contract';
import type { Deps } from './deps';
import { errorHandler, notFoundHandler } from './http/errors';
import { authRoutes } from './routes/auth';
import { healthRoutes } from './routes/health';
import { deviceRoutes } from './routes/device';
import { deviceAppRoutes } from './routes/devices';
import { devRoutes } from './routes/dev';
import { historyRoutes } from './routes/history';
import { lineRoutes } from './routes/line';
import { lineWebhookRoutes } from './routes/lineWebhook';
import { memberRoutes } from './routes/members';
import { medicationRoutes } from './routes/medications';
import { patientRoutes } from './routes/patients';
import { pushRoutes } from './routes/push';
import { settingsRoutes } from './routes/settings';

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

/** Bearer tokens that travel in a path (invite links) are cut out before the URL is logged (NFR-7). */
export const redactUrl = (url: string) => url.replace(/\/invites\/[^/?#]+/g, '/invites/[redacted]');

interface LoggedRequest { method: string; url: string; hostname?: string; ip?: string; socket?: { remotePort?: number } }

/** pino options: JSON logs with request id (NFR-10); secrets and passwords are redacted (NFR-7). */
export const loggerOptions = (level: string) => ({
  level,
  serializers: {
    req: (req: LoggedRequest) => ({
      method: req.method, url: redactUrl(req.url), host: req.hostname, remoteAddress: req.ip, remotePort: req.socket?.remotePort,
    }),
  },
  redact: {
    paths: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]', '*.password', '*.healthNote'],
    censor: '[redacted]',
  },
});

export async function buildApp(deps: Deps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: loggerOptions(deps.env.LOG_LEVEL),
    bodyLimit: 64 * 1024,
    // keep a request id from the proxy when it looks sane, otherwise make one
    genReqId: (req) => {
      const given = req.headers['x-request-id'];
      return typeof given === 'string' && REQUEST_ID.test(given) ? given : randomUUID();
    },
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);
  app.addHook('onSend', async (req, reply) => { reply.header('x-request-id', req.id); });

  await app.register(cookie);
  await app.register(healthRoutes(deps));
  await app.register(authRoutes(deps), { prefix: API_PREFIX });
  await app.register(patientRoutes(deps), { prefix: API_PREFIX });
  await app.register(medicationRoutes(deps), { prefix: API_PREFIX });
  await app.register(settingsRoutes(deps), { prefix: API_PREFIX });
  await app.register(historyRoutes(deps), { prefix: API_PREFIX });
  await app.register(memberRoutes(deps), { prefix: API_PREFIX });
  await app.register(deviceAppRoutes(deps), { prefix: API_PREFIX });
  await app.register(lineRoutes(deps), { prefix: API_PREFIX });
  await app.register(pushRoutes(deps), { prefix: API_PREFIX });
  await app.register(deviceRoutes(deps), { prefix: DEVICE_PREFIX });
  await app.register(lineWebhookRoutes(deps));
  await app.register(devRoutes(deps));
  return app;
}
