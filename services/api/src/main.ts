/** Process entry: parse env, open the database (running migrations), start HTTP. */
import pino from 'pino';
import { buildApp, loggerOptions } from './app';
import { systemClock } from './clock';
import { fieldCipher } from './crypto';
import { openPostgres } from './db/client';
import { DeviceWake } from './deviceWake';
import { EnvError, parseEnv } from './env';
import { makeNotifiers } from './notify';

async function main() {
  const env = parseEnv(process.env);
  const database = await openPostgres(env.DATABASE_URL);
  const app = await buildApp({
    env, database, clock: systemClock, cipher: fieldCipher(env.DATA_ENCRYPTION_KEY), deviceWake: new DeviceWake(),
    ...makeNotifiers(env, systemClock),
  });
  const shutdown = (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    app.close().then(() => database.close()).then(() => process.exit(0), (err: unknown) => {
      app.log.error({ err }, 'unclean shutdown');
      process.exit(1);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  await app.listen({ port: env.PORT, host: env.HOST });
}

main().catch((err: unknown) => {
  const log = pino(loggerOptions('info'));
  if (err instanceof EnvError) log.fatal(err.message);
  else log.fatal({ err }, 'failed to start');
  process.exit(1);
});
