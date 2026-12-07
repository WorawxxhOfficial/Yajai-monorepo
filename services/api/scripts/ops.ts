/**
 * Operator scripts (FR-OPS-2), run where the server's env is (e.g. `docker compose exec api`):
 *   pnpm reset-password <email>      prints a one-time reset link (60 minutes)
 *   pnpm list-devices                id, patient, online, last seen, firmware
 *   pnpm export-patient <patientId>  all data of one patient as JSON on stdout
 */
import { deviceOnline } from '@yajai/domain';
import { z } from 'zod';
import { systemClock } from '../src/clock';
import { fieldCipher } from '../src/crypto';
import { openPostgres } from '../src/db/client';
import { listDevices } from '../src/db/repositories/devices';
import { findUserByEmail } from '../src/db/repositories/users';
import { parseEnv } from '../src/env';
import { exportPatient } from '../src/services/export';
import { makeResetLink } from '../src/services/passwordReset';

const CommandSchema = z.discriminatedUnion('cmd', [
  z.object({ cmd: z.literal('reset-password'), arg: z.email() }),
  z.object({ cmd: z.literal('list-devices'), arg: z.undefined() }),
  z.object({ cmd: z.literal('export-patient'), arg: z.uuid() }),
]);

async function main(): Promise<void> {
  const c = CommandSchema.parse({ cmd: process.argv[2], arg: process.argv[3] });
  const env = parseEnv(process.env);
  const database = await openPostgres(env.DATABASE_URL);
  const out = (v: unknown) => process.stdout.write(`${typeof v === 'string' ? v : JSON.stringify(v, null, 2)}\n`);
  try {
    const db = database.db;
    const now = systemClock.now();
    if (c.cmd === 'reset-password') {
      const user = await findUserByEmail(db, c.arg.toLowerCase());
      if (!user) throw new Error(`no account with email ${c.arg}`);
      const link = await db.transaction((tx) => makeResetLink({ env, clock: systemClock }, tx, user.id, null));
      out(`${link.url}\n(expires ${link.expiresAt})`);
    } else if (c.cmd === 'list-devices') {
      const rows = await listDevices(db);
      out(rows.map((d) => [d.id, d.patientId ?? '-', deviceOnline(d.lastSeenAt, now) ? 'online' : 'offline', d.lastSeenAt?.toISOString() ?? '-', d.fw ?? '-'].join('\t')).join('\n'));
    } else {
      const data = await exportPatient(db, fieldCipher(env.DATA_ENCRYPTION_KEY), c.arg, now);
      if (!data) throw new Error(`no patient ${c.arg}`);
      out(data);
    }
  } finally {
    await database.close();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
