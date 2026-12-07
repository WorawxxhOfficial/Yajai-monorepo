/** Password hashing with argon2id (FR-AUTH-1). */
import { hash, verify } from '@node-rs/argon2';

/** `Algorithm.Argon2id` is a const enum, which isolatedModules cannot import; its value is 2. */
const ARGON2ID = 2;

const OPTIONS = { algorithm: ARGON2ID, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (password: string) => hash(password, OPTIONS);

/** A hash of a random password, verified against when the email does not exist, so timing does not leak it. */
const DUMMY_HASH = hash('yajai-no-such-user-dummy-password', OPTIONS);

export async function verifyPassword(stored: string | null, password: string): Promise<boolean> {
  return verify(stored ?? (await DUMMY_HASH), password);
}
