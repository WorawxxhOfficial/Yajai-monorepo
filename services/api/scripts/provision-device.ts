/**
 * Make new devices at the workshop (FR-OPS-1, BRD 11). For each device it adds a row (hashes only) and writes
 *   <out>/<deviceId>/secrets.h   flash with the firmware; never commit (git-ignored)
 *   <out>/stickers.pdf           40 × 40 mm pairing stickers (QR + id + claim code)
 *   <out>/devices.csv            id and claim code of each device, for the workshop log (no secrets)
 *
 *   DATABASE_URL=... PUBLIC_URL=https://app.example SERVER_URL=https://api.example \
 *     pnpm --filter @yajai/api provision-device --count 3 --out provisioned
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { openPostgres } from '../src/db/client';
import { provisionDevice, secretsHeader, type DeviceCredentials } from '../src/services/provisioning';
import { stickerPdf } from './sticker';

const EnvSchema = z.object({
  DATABASE_URL: z.string().url(),
  /** the web app; the sticker QR opens its pair screen */
  PUBLIC_URL: z.string().url(),
  /** what the firmware calls; often the same host as PUBLIC_URL */
  SERVER_URL: z.string().url(),
});

const ArgsSchema = z.object({
  count: z.coerce.number().int().min(1).max(100),
  out: z.string().min(1),
});

async function main(): Promise<void> {
  const env = EnvSchema.parse(process.env);
  const { values } = parseArgs({ options: { count: { type: 'string', default: '1' }, out: { type: 'string', default: 'provisioned' } } });
  const args = ArgsSchema.parse(values);
  const out = resolve(args.out);
  const database = await openPostgres(env.DATABASE_URL);
  const made: DeviceCredentials[] = [];
  try {
    for (let i = 0; i < args.count; i++) made.push(await provisionDevice(database.db, new Date()));
  } finally {
    await database.close();
  }
  for (const c of made) {
    await mkdir(join(out, c.deviceId), { recursive: true });
    await writeFile(join(out, c.deviceId, 'secrets.h'), secretsHeader(c, env.SERVER_URL), { mode: 0o600 });
  }
  await writeFile(join(out, 'stickers.pdf'), await stickerPdf(made, env.PUBLIC_URL));
  await writeFile(join(out, 'devices.csv'), ['deviceId,claimCode', ...made.map((c) => `${c.deviceId},${c.claimCode}`), ''].join('\n'));
  console.warn(`made ${made.length} device(s): ${made.map((c) => c.deviceId).join(', ')}; files in ${out}`);
}

main().catch((err: unknown) => {
  console.error(err instanceof z.ZodError ? z.prettifyError(err) : err);
  process.exit(1);
});
