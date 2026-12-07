import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CLAIM_MAX_FAILURES } from '@yajai/contract';
import { afterClaimFailure, claimLocked, deviceOnline, NO_CLAIM_LOCK, pairingExpiry, slotPills, type ClaimLock } from './device';
import { at } from './time';

const t0 = at('2026-12-06', '10:00');
const plus = (min: number) => new Date(t0.getTime() + min * 60_000);

describe('device online (BRD 10)', () => {
  it('is online for 3 minutes after the last status', () => {
    expect(deviceOnline(null, t0)).toBe(false);
    expect(deviceOnline(t0, plus(2))).toBe(true);
    expect(deviceOnline(t0, plus(3))).toBe(false);
  });
});

describe('claim code lockout (FR-PAIR-1)', () => {
  const fail = (lock: ClaimLock, times: number, minute: (i: number) => number) =>
    Array.from({ length: times }).reduce<ClaimLock>((l, _, i) => afterClaimFailure(l, plus(minute(i))), lock);

  it('locks for 1 hour on the 5th wrong code within an hour', () => {
    const four = fail(NO_CLAIM_LOCK, 4, (i) => i * 10);
    expect(claimLocked(four, plus(40))).toBe(false);
    const locked = afterClaimFailure(four, plus(50));
    expect(claimLocked(locked, plus(50))).toBe(true);
    expect(claimLocked(locked, plus(109))).toBe(true);
    expect(claimLocked(locked, plus(110))).toBe(false);
  });

  it('does not count failures that are more than an hour apart', () => {
    const spread = fail(NO_CLAIM_LOCK, 8, (i) => i * 20);
    expect(spread.lockedUntil).toBeNull();
    expect(spread.failures).toBeLessThan(CLAIM_MAX_FAILURES);
  });

  it('never locks with fewer than 5 failures inside one window (property)', () => {
    fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 600 }), { maxLength: 30 }), (gaps) => {
      let lock = NO_CLAIM_LOCK;
      let minute = 0;
      const times: number[] = [];
      for (const g of gaps) {
        minute += g;
        lock = afterClaimFailure(lock, plus(minute));
        times.push(minute);
        if (lock.lockedUntil) {
          const window = times.slice(-CLAIM_MAX_FAILURES);
          expect(window).toHaveLength(CLAIM_MAX_FAILURES);
          times.length = 0;
        }
      }
    }));
  });
});

describe('pairing and slots', () => {
  it('gives a pairing request 60 seconds', () => {
    expect(pairingExpiry(t0).getTime() - t0.getTime()).toBe(60_000);
  });

  it('fills only planned slots with the pills of their round', () => {
    const meds = [{ perDose: 2, rounds: ['morning', 'bedtime'] as const }, { perDose: 1, rounds: ['morning'] as const }];
    const pills = slotPills([1, 4, 5, 8], meds);
    expect(pills).toHaveLength(28);
    expect([pills[0], pills[1], pills[3], pills[4], pills[7], pills[8]]).toEqual([3, 0, 2, 3, 2, 0]);
  });
});
