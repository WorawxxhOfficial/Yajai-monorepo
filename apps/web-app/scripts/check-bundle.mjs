#!/usr/bin/env node
/**
 * FR-DEMO-2: a normal build must not contain demo code or demo data. Fails when any marker below is found
 * in dist/. Skipped for VITE_DEMO=1 builds, which are supposed to contain them.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const DIST = new URL('../dist/', import.meta.url).pathname;
// strings that only exist in src/demo (seed names, device id, class name, demo clock label)
const MARKERS = ['คุณยายมาลี', 'YJ-0412', 'DemoApiClient', 'เวลาจำลอง', 'yajai-web-app-v3'];

if (process.env.VITE_DEMO === '1') {
  console.log('check-bundle: demo build, skipped');
  process.exit(0);
}

async function files(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(entries.map((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)])));
  return nested.flat();
}

const found = [];
for (const file of await files(DIST)) {
  if (!/\.(js|html|css|json|webmanifest)$/.test(file)) continue;
  const text = await readFile(file, 'utf8');
  for (const marker of MARKERS) if (text.includes(marker)) found.push(`${file}: ${marker}`);
}

if (found.length > 0) {
  console.error(`check-bundle: demo code found in a normal build:\n${found.join('\n')}`);
  process.exit(1);
}
console.log('check-bundle: no demo code in dist');
