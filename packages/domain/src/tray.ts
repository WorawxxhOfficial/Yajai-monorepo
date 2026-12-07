import { TRAY_TIMEOUT_MINUTES } from '@yajai/contract';
import { addMinutes } from './time';

export interface TrayFacts {
  dispensedAt: Date | null;
  pickedAt: Date | null;
  /** caregivers were already told for this round */
  notified: boolean;
}

/**
 * Pills left in the tray for more than 10 minutes notify caregivers once per round (BRD 4.7).
 * The round outcome does not change.
 */
export function trayTimeoutDue(t: TrayFacts, now: Date): boolean {
  if (!t.dispensedAt || t.pickedAt || t.notified) return false;
  return now > addMinutes(t.dispensedAt, TRAY_TIMEOUT_MINUTES);
}
