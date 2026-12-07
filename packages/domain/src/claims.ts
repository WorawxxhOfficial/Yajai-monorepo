import { CLAIM_RELEASE_MINUTES } from '@yajai/contract';
import { addMinutes } from './time';
import type { Decision } from './transitions';
import type { RoundView } from './rounds';

/** A group member's claim on a round (BRD 4.5). */
export interface ClaimFact {
  lineUserId: string;
  at: Date;
}

/** `active` until 30 minutes pass without a confirm, then the round is unclaimed again. */
export type ClaimStatus = 'none' | 'active' | 'lapsed';

export function claimStatus(claim: ClaimFact | null, now: Date): ClaimStatus {
  if (!claim) return 'none';
  return now < addMinutes(claim.at, CLAIM_RELEASE_MINUTES) ? 'active' : 'lapsed';
}

/** Holder of the claim right now, or null. */
export const activeClaimant = (claim: ClaimFact | null, now: Date) =>
  (claimStatus(claim, now) === 'active' && claim ? claim.lineUserId : null);

const isOpen = (v: RoundView, now: Date) => !v.facts.outcome && now >= v.start && now < v.closeAt;

/**
 * First to press "ฉันจะโทรถาม" / "ฉันไปดูให้" gets the claim. Pressing again as the holder renews it;
 * anyone else gets CLAIMED_BY_SOMEONE_ELSE while the claim is active.
 */
export function decideClaim(v: RoundView, claim: ClaimFact | null, lineUserId: string, now: Date): Decision<ClaimFact> {
  if (!isOpen(v, now)) return { ok: false, code: 'ROUND_ALREADY_CLOSED' };
  const holder = activeClaimant(claim, now);
  if (holder && holder !== lineUserId) return { ok: false, code: 'CLAIMED_BY_SOMEONE_ELSE' };
  return { ok: true, value: { lineUserId, at: now } };
}

/** Only the active claimant in the group may press "ยืนยันว่ากินแล้ว" (caregivers use `confirm` directly). */
export function decideGroupConfirm(v: RoundView, claim: ClaimFact | null, lineUserId: string, now: Date): Decision<true> {
  if (v.facts.outcome || now >= v.closeAt) return { ok: false, code: 'ROUND_ALREADY_CLOSED' };
  const holder = activeClaimant(claim, now);
  if (holder === lineUserId) return { ok: true, value: true };
  return { ok: false, code: holder ? 'CLAIMED_BY_SOMEONE_ELSE' : 'FORBIDDEN' };
}
