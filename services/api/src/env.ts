/**
 * Configuration, parsed once at start-up (BRD 12.1). Nothing else reads `process.env`.
 * A missing or malformed variable stops the server with a message that names it.
 */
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
});
export type Env = z.infer<typeof EnvSchema>;

export class EnvError extends Error {}

/** Parse the environment; throws EnvError listing every bad variable by name. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = EnvSchema.safeParse(source);
  if (result.success) return result.data;
  const lines = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
  throw new EnvError(`Invalid environment:\n${lines.join('\n')}`);
}
