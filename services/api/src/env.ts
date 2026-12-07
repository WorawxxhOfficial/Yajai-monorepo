/**
 * Configuration, parsed once at start-up (BRD 12.1). Nothing else reads `process.env`.
 * A missing or malformed variable stops the server with a message that names it.
 */
import { createHmac } from 'node:crypto';
import { z } from 'zod';

const base64Key32 = z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64 (openssl rand -base64 32)');
const emailList = z.string().default('').transform((v) => v.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean));

export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** postgres://user:password@host:5432/db */
  DATABASE_URL: z.url(),
  /** public origin, e.g. https://yajai.example.com; used for links and the Secure cookie flag */
  PUBLIC_URL: z.url(),
  SESSION_SECRET: base64Key32,
  DATA_ENCRYPTION_KEY: base64Key32,
  OPERATOR_EMAILS: emailList,
  /** signs LINE button data (FR-LINE-5); outside production it may be left out and is derived from SESSION_SECRET */
  POSTBACK_SIGNING_KEY: base64Key32.optional(),
  /** `live` sends to LINE; `log` keeps messages in /dev/outbox. Default: live in production, log elsewhere */
  LINE_MODE: z.enum(['live', 'log']).optional(),
  LINE_CHANNEL_SECRET: z.string().min(1).optional(),
  LINE_CHANNEL_ACCESS_TOKEN: z.string().min(1).optional(),
  /** the bot's basic id like @123abcde, for "add friend" links */
  LINE_BOT_BASIC_ID: z.string().min(1).optional(),
  /** Web Push keys from `pnpm gen-vapid`; without them push is off (allowed outside production only) */
  VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  VAPID_SUBJECT: z.string().regex(/^(mailto:|https:)/, 'must start with mailto: or https:').optional(),
  /** Google sign-in (FR-AUTH-2); without both the Google button is hidden */
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
}).superRefine((e, ctx) => {
  const need = (name: keyof typeof e, why: string) => {
    if (!e[name]) ctx.addIssue({ code: 'custom', path: [name], message: `required ${why}` });
  };
  const prod = e.NODE_ENV === 'production';
  if (prod) need('POSTBACK_SIGNING_KEY', 'in production');
  if ((e.LINE_MODE ?? (prod ? 'live' : 'log')) === 'live') {
    for (const n of ['LINE_CHANNEL_SECRET', 'LINE_CHANNEL_ACCESS_TOKEN', 'LINE_BOT_BASIC_ID'] as const) need(n, 'when LINE_MODE is live');
  }
  if (prod) for (const n of ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'] as const) need(n, 'in production');
  const vapid = [e.VAPID_PUBLIC_KEY, e.VAPID_PRIVATE_KEY, e.VAPID_SUBJECT].filter(Boolean).length;
  if (vapid > 0 && vapid < 3) ctx.addIssue({ code: 'custom', path: ['VAPID_PUBLIC_KEY'], message: 'set all three VAPID variables or none' });
  if (Boolean(e.GOOGLE_CLIENT_ID) !== Boolean(e.GOOGLE_CLIENT_SECRET)) {
    ctx.addIssue({ code: 'custom', path: ['GOOGLE_CLIENT_ID'], message: 'set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET or neither' });
  }
}).transform((e) => ({
  ...e,
  lineMode: e.LINE_MODE ?? (e.NODE_ENV === 'production' ? 'live' as const : 'log' as const),
  postbackKey: e.POSTBACK_SIGNING_KEY
    ? Buffer.from(e.POSTBACK_SIGNING_KEY, 'base64')
    : createHmac('sha256', Buffer.from(e.SESSION_SECRET, 'base64')).update('yajai-postback').digest(),
  vapid: e.VAPID_PUBLIC_KEY && e.VAPID_PRIVATE_KEY && e.VAPID_SUBJECT
    ? { publicKey: e.VAPID_PUBLIC_KEY, privateKey: e.VAPID_PRIVATE_KEY, subject: e.VAPID_SUBJECT }
    : null,
  google: e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET
    ? { clientId: e.GOOGLE_CLIENT_ID, clientSecret: e.GOOGLE_CLIENT_SECRET, redirectUri: `${e.PUBLIC_URL.replace(/\/$/, '')}/api/v1/auth/google/callback` }
    : null,
}));
export type Env = z.infer<typeof EnvSchema>;

export class EnvError extends Error {}

/** Parse the environment; throws EnvError listing every bad variable by name. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  // `NAME=` in an env file means "not set" (deploy/.env.example leaves optional values empty)
  const given = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v.trim() !== ''));
  const result = EnvSchema.safeParse(given);
  if (result.success) return result.data;
  const lines = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
  throw new EnvError(`Invalid environment:\n${lines.join('\n')}`);
}
