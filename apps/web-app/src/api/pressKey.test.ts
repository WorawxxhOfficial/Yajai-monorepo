import { describe, expect, it } from 'vitest';
import { pressKeys } from './pressKey';

describe('pressKeys', () => {
  it('reuses a key for the same input and makes a new one for another input', () => {
    const keyFor = pressKeys();
    const a = keyFor({ kind: 'skip', reason: 'doctor' });
    expect(keyFor({ kind: 'skip', reason: 'doctor' })).toBe(a);
    expect(keyFor({ kind: 'skip', reason: 'away' })).not.toBe(a);
  });

  it('starts fresh on a new screen visit', () => {
    expect(pressKeys()('x')).not.toBe(pressKeys()('x'));
  });
});
