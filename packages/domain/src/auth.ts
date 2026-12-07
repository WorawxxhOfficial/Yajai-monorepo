import { LOGIN_LOCK_MINUTES, LOGIN_MAX_FAILURES, LOGIN_WINDOW_MINUTES, SESSION_DAYS } from '@yajai/contract';
import { addMinutes } from './time';

/**
 * FR-AUTH-1: 5 failed logins within 15 minutes lock the email for 15 minutes, counted from the
 * failure that completed the five. Returns the end of the lock, or null when not locked at `now`.
 * Pass the failures of the last 30 minutes; attempts during a lock are not recorded.
 */
export function loginLockedUntil(failures: readonly Date[], now: Date): Date | null {
  const sorted = [...failures].sort((a, b) => a.getTime() - b.getTime());
  let until: Date | null = null;
  for (let i = 0; i + LOGIN_MAX_FAILURES - 1 < sorted.length; i++) {
    const last = sorted[i + LOGIN_MAX_FAILURES - 1];
    if (last <= addMinutes(sorted[i], LOGIN_WINDOW_MINUTES)) {
      const end = addMinutes(last, LOGIN_LOCK_MINUTES);
      if (!until || end > until) until = end;
    }
  }
  return until && until > now ? until : null;
}

/** How far back `loginLockedUntil` needs failures. */
export const LOGIN_LOOKBACK_MINUTES = LOGIN_WINDOW_MINUTES + LOGIN_LOCK_MINUTES;

/** FR-AUTH-3: sessions last 30 days and renew on use. Renew at most hourly to avoid a write per request. */
export const sessionExpiry = (now: Date) => addMinutes(now, SESSION_DAYS * 24 * 60);
export const SESSION_RENEW_AFTER_MINUTES = 60;
export const sessionNeedsRenewal = (lastSeenAt: Date, now: Date) => now >= addMinutes(lastSeenAt, SESSION_RENEW_AFTER_MINUTES);
