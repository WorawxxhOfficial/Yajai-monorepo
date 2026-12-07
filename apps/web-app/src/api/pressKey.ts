/**
 * Idempotency keys for presses (FR-D2-4). Within one screen visit, the same action with the same input
 * reuses its key, so a double tap or a network retry is recorded once by the API. A different input
 * (another skip reason, an edited form) gets a new key, because the server refuses a key reused with
 * another body.
 */
import { useState } from 'react';

/** Keys for one screen visit: the same input always gets the same key. */
export function pressKeys(newKey: () => string = () => crypto.randomUUID()): (input: unknown) => string {
  const known = new Map<string, string>();
  return (input) => {
    const sig = JSON.stringify(input);
    const existing = known.get(sig);
    if (existing) return existing;
    const key = newKey();
    known.set(sig, key);
    return key;
  };
}

export function usePressKeys(): (input: unknown) => string {
  const [keyFor] = useState(() => pressKeys());
  return keyFor;
}
