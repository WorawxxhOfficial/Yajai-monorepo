/** Everything a route or service needs, built once in `main.ts` (or by the test harness). */
import type { Background } from './background';
import type { Clock } from './clock';
import type { FieldCipher } from './crypto';
import type { Database } from './db/client';
import type { DeviceWake } from './deviceWake';
import type { Env } from './env';
import type { LogNotifier } from './notify/logNotifier';
import type { Notifier } from './notify/notifier';
import type { GoogleOidc } from './oidc/google';

export interface Deps {
  env: Env;
  database: Database;
  clock: Clock;
  cipher: FieldCipher;
  deviceWake: DeviceWake;
  notifier: Notifier;
  outbox: LogNotifier;
  background: Background;
  /** null when GOOGLE_CLIENT_ID is not set (FR-AUTH-2) */
  google: GoogleOidc | null;
}
