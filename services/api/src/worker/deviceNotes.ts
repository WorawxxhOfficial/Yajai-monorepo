/**
 * Caregiver notes that come from device events, not from the clock: pills left in the tray (BRD 4.7) and a
 * dispense reported after the round closed (BRD 10, Q19). Written as notification rows inside the event's
 * transaction; the sender sends them on its next tick. The unique key makes each note once per round.
 */
import type { DateKey, RoundKey } from '@yajai/contract';
import type { Db } from '../db/client';
import { insertNotifications } from '../db/repositories/notifications';
import type { PatientRow } from '../db/repositories/patients';
import type { Deps } from '../deps';
import { lateDispense, pushPayload, trayLeft } from '../notify/messages';
import { loadContext } from '../services/rounds';
import { roundContext, rowsFor } from './outgoing';
import { recipientsOf } from './recipients';

export type DeviceNote = 'tray' | 'late_dispense';

const LINE_OF = { tray: trayLeft, late_dispense: lateDispense } as const;

export async function noteToCaregivers(
  deps: Deps, tx: Db, patient: PatientRow, date: DateKey, round: RoundKey, note: DeviceNote, now: Date,
): Promise<void> {
  const ctx = await loadContext(tx, { patient, membership: { role: 'caregiver', roles: [] } }, date);
  const c = roundContext(deps, patient, ctx, date, round, now, 'private');
  const { caregiver } = await recipientsOf(tx, patient.id);
  await insertNotifications(tx, rowsFor(patient.id, { date, round, step: note, reminder: false }, caregiver, {
    line: LINE_OF[note](c), push: pushPayload(note, c),
  }, now));
}
