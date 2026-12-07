/** Round times and notification settings (FR-SET-2, FR-SET-3). */
import type { Action, Settings, SettingsPatch } from '@yajai/contract';
import { required, validateScheduleChange } from '@yajai/domain';
import type { Db } from '../db/client';
import { bumpDeviceConfig } from '../db/repositories/devices';
import { appendAudit } from '../db/repositories/audit';
import {
  getEscalationSettings, saveSchedule, scheduleOf, scheduleVersions, updateEscalationSettings, type PatientForUser,
} from '../db/repositories/patients';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { requireAccess } from '../http/access';

export async function readSettings(db: Db, access: PatientForUser): Promise<Settings> {
  return { schedule: scheduleOf(access.patient), escalation: await getEscalationSettings(db, access.patient.id) };
}

/** Each part needs its own right: round times `edit_schedule`, the rest `edit_settings` (BRD 9.4). */
export async function patchSettings(deps: Deps, tx: Db, userId: string, patientId: string, patch: SettingsPatch): Promise<Settings> {
  const now = deps.clock.now();
  const needs: Action[] = [...(patch.schedule ? ['edit_schedule' as const] : []), ...(patch.escalation ? ['edit_settings' as const] : [])];
  let access: PatientForUser | null = null;
  for (const action of needs.length > 0 ? needs : ['edit_settings' as const]) access = await requireAccess(tx, userId, patientId, action);
  const patient = required(access, 'checked access');
  if (patch.schedule) {
    const problems = validateScheduleChange(await scheduleVersions(tx, patientId), patch.schedule, now);
    if (problems.length > 0) throw new AppError('SCHEDULE_INVALID', { problems });
    await saveSchedule(tx, patientId, patch.schedule, now, userId);
  }
  if (patch.escalation) await updateEscalationSettings(tx, patientId, patch.escalation, now);
  // the device runs round times and night hours offline: its next status sees a new config version (BRD 10)
  await bumpDeviceConfig(tx, patientId);
  await appendAudit(tx, {
    actorType: 'user', actorId: userId, action: 'settings.update', targetType: 'patient', targetId: patientId, at: now,
    details: { schedule: patch.schedule ?? null, escalation: patch.escalation ?? null },
  });
  return { schedule: patch.schedule ?? scheduleOf(patient.patient), escalation: await getEscalationSettings(tx, patientId) };
}
