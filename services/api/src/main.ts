/** Process entry: parse env, open the database (running migrations), start HTTP and the worker. */
import pino from 'pino';
import { buildApp, loggerOptions } from './app';
import { Background } from './background';
import { systemClock } from './clock';
import { fieldCipher } from './crypto';
import { openPostgres } from './db/client';
import { DeviceWake } from './deviceWake';
import { EnvError, parseEnv } from './env';
import { makeNotifiers } from './notify';
import { LiveGoogleOidc } from './oidc/google';
import { Worker } from './worker';

async function main() {
  const env = parseEnv(process.env);
  const database = await openPostgres(env.DATABASE_URL);
  const deps = {
    env, database, clock: systemClock, cipher: fieldCipher(env.DATA_ENCRYPTION_KEY), deviceWake: new DeviceWake(), background: new Background(),
    ...makeNotifiers(env, systemClock),
    google: env.google ? new LiveGoogleOidc(env.google, (url, init) => fetch(url, init)) : null,
  };
  const app = await buildApp(deps);
  const worker = new Worker(deps, app.log.child({ component: 'worker' }));
  const shutdown = (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    worker.stop().then(() => app.close()).then(() => deps.background.drain()).then(() => database.close()).then(() => process.exit(0), (err: unknown) => {
      app.log.error({ err }, 'unclean shutdown');
      process.exit(1);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  await app.listen({ port: env.PORT, host: env.HOST });
  worker.start();
}

main().catch((err: unknown) => {
  const log = pino(loggerOptions('info'));
  if (err instanceof EnvError) log.fatal(err.message);
  else log.fatal({ err }, 'failed to start');
  process.exit(1);
});
