/** Device rules (BRD 4.8, 5.8, 10): online state, claim-code lockout, what goes into each slot. */
import {
  CLAIM_LOCK_MINUTES, CLAIM_MAX_FAILURES, DEVICE_OFFLINE_AFTER_MINUTES, PAIRING_SECONDS, PILL_SLOTS, ROUND_KEYS,
} from '@yajai/contract';
import { pillsForRound, type MedForSlots } from './slots';
import { addMinutes } from './time';

/** Online while the last status is less than 3 minutes old (BRD 10). */
export const deviceOnline = (lastSeenAt: Date | null, now: Date) =>
  lastSeenAt !== null && now < addMinutes(lastSeenAt, DEVICE_OFFLINE_AFTER_MINUTES);

export interface ClaimLock {
  /** wrong codes since `windowStart` */
  failures: number;
  windowStart: Date | null;
  lockedUntil: Date | null;
}

export const NO_CLAIM_LOCK: ClaimLock = { failures: 0, windowStart: null, lockedUntil: null };

/** True while the device refuses claim attempts (FR-PAIR-1). */
export const claimLocked = (lock: ClaimLock, now: Date) => lock.lockedUntil !== null && now < lock.lockedUntil;

/**
 * State after a wrong claim code (FR-PAIR-1): 5 wrong codes within 1 hour lock the device for 1 hour.
 * The count restarts when its first failure is an hour old, and after a lock.
 */
export function afterClaimFailure(lock: ClaimLock, now: Date): ClaimLock {
  const fresh = lock.windowStart === null || now >= addMinutes(lock.windowStart, CLAIM_LOCK_MINUTES);
  const failures = (fresh ? 0 : lock.failures) + 1;
  const windowStart = fresh ? now : lock.windowStart;
  if (failures >= CLAIM_MAX_FAILURES) return { failures: 0, windowStart: null, lockedUntil: addMinutes(now, CLAIM_LOCK_MINUTES) };
  return { failures, windowStart, lockedUntil: null };
}

/** A pairing request is open for 60 seconds (FR-PAIR-2). */
export const pairingExpiry = (now: Date) => new Date(now.getTime() + PAIRING_SECONDS * 1000);

/** Pills per slot (slot 1 first) for the slots in `plan`; slots outside the plan hold 0. */
export function slotPills(plan: readonly number[], meds: readonly MedForSlots[]): number[] {
  const inPlan = new Set(plan);
  return Array.from({ length: PILL_SLOTS }, (_, i) => (inPlan.has(i + 1) ? pillsForRound(meds, ROUND_KEYS[i % 4]) : 0));
}
