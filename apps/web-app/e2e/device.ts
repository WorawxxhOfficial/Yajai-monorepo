/**
 * A provisioned device for e2e: `scripts/provision-device` adds it to the e2e database and `scripts/device-sim`
 * runs it against the API, pressing the pairing button and reaching each refill slot on its own.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { API_PORT, APP_PORT, E2E_DATABASE_URL } from '../playwright.config';

const API_DIR = new URL('../../../services/api/', import.meta.url).pathname;
const TSX = join(API_DIR, 'node_modules/.bin/tsx');

function run(args: string[], env: Record<string, string>): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(TSX, args, { cwd: API_DIR, env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (b: Buffer) => { err += b.toString(); });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${args.join(' ')} exited ${code}: ${err}`))));
  });
}

export interface SimDevice { deviceId: string; claimCode: string; stop: () => Promise<void> }

export async function startSimDevice(): Promise<SimDevice> {
  const out = await mkdtemp(join(tmpdir(), 'yajai-device-'));
  await run(['scripts/provision-device.ts', '--count', '1', '--out', out], {
    DATABASE_URL: E2E_DATABASE_URL, PUBLIC_URL: `http://localhost:${APP_PORT}`, API_BASE: `http://localhost:${API_PORT}`,
  });
  const [, row] = (await readFile(join(out, 'devices.csv'), 'utf8')).trim().split('\n');
  const [deviceId, claimCode] = (row ?? '').split(',');
  if (!deviceId || !claimCode) throw new Error('provision-device wrote no device');
  const header = await readFile(join(out, deviceId, 'secrets.h'), 'utf8');
  const secret = /YAJAI_DEVICE_SECRET "([^"]+)"/.exec(header)?.[1];
  if (!secret) throw new Error('secrets.h has no secret');
  const sim: ChildProcess = spawn(TSX, ['scripts/device-sim.ts'], {
    cwd: API_DIR, stdio: 'ignore',
    env: { ...process.env, DEVICE_ID: deviceId, DEVICE_SECRET: secret, API_BASE: `http://localhost:${API_PORT}` },
  });
  return {
    deviceId, claimCode,
    stop: async () => {
      sim.kill('SIGTERM');
      await rm(out, { recursive: true, force: true });
    },
  };
}
