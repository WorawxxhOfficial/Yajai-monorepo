import { describe, expect, it } from 'vitest';
import { DEVICE_RATE_LIMIT_PER_MINUTE } from '@yajai/contract';
import { DeviceRateLimit } from './deviceAuth';

describe('DeviceRateLimit (BRD 10: 120 requests a minute per device)', () => {
  it('allows the limit, refuses the next, and opens again in the next window', () => {
    const limit = new DeviceRateLimit();
    const results = Array.from({ length: DEVICE_RATE_LIMIT_PER_MINUTE + 1 }, () => limit.hit('YJ-AAAA', 1000));
    expect(results.filter(Boolean)).toHaveLength(DEVICE_RATE_LIMIT_PER_MINUTE);
    expect(results.at(-1)).toBe(false);
    expect(limit.hit('YJ-BBBB', 1000)).toBe(true);
    expect(limit.hit('YJ-AAAA', 61_000)).toBe(true);
  });

  it('forgets old windows once it tracks many devices', () => {
    const limit = new DeviceRateLimit();
    for (let i = 0; i <= 10_001; i++) limit.hit(`D${i}`, 0);
    expect(limit.hit('late', 70_000)).toBe(true);
    expect(limit.hit('D0', 70_000)).toBe(true);
  });
});
