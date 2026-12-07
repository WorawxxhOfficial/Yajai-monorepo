/** Database rows + domain views → contract DTOs. The only place response shapes are assembled. */
import type {
  Actor, DeviceSummary, Patient, RoundRecord, RoundView as RoundViewDto, SentNotification,
} from '@yajai/contract';
import {
  claimStatus, deviceOnline, stepFired, type EscalationStep, type RoundFacts, type RoundView,
} from '@yajai/domain';
import type { FieldCipher } from '../crypto';
import type { DeviceRow } from '../db/repositories/devices';
import type { NotificationRow } from '../db/repositories/notifications';
import type { Membership, PatientRow } from '../db/repositories/patients';
import { scheduleOf } from '../db/repositories/patients';
import type { RoundRecordRow } from '../db/repositories/rounds';
import type { StoredSnooze } from '../db/schema';

/** What the app shows about a device; online means a status within the last 3 minutes (BRD 10). */
export function deviceSummary(d: DeviceRow, now: Date): DeviceSummary {
  return {
    id: d.id, online: deviceOnline(d.lastSeenAt, now), lastSeenAt: d.lastSeenAt?.toISOString() ?? null, fw: d.fw,
    slot: d.slot, trayHasPills: d.trayHasPills,
  };
}

/** The care group as the app names it; LINE does not send the group's own name with the link. */
export const groupLabel = (g: { name: string | null } | null | undefined) => (g ? g.name ?? 'กลุ่ม LINE' : null);

export function patientDto(
  p: PatientRow, m: Membership, cipher: FieldCipher, device: DeviceSummary | null, group: { name: string | null } | null = null,
): Patient {
  const isCaregiver = m.roles.includes('caregiver');
  return {
    id: p.id,
    displayName: p.displayName,
    initial: p.initial,
    age: p.age,
    phone: p.phone,
    schedule: scheduleOf(p),
    myRole: m.role,
    // health notes never leave the caregivers (FR-ONB-2, BRD 4.3 rule 6)
    healthNote: isCaregiver && p.healthNoteEnc ? cipher.decrypt(p.healthNoteEnc) : null,
    device,
    lineGroupName: groupLabel(group),
    createdAt: p.createdAt.toISOString(),
  };
}

/** Facts the domain rules read from a stored record. */
export function factsOf(row: RoundRecordRow | undefined): RoundFacts {
  return {
    outcome: row?.outcome ?? null,
    outcomeAt: row?.outcomeAt ?? null,
    snoozes: (row?.snoozes ?? []).map((s: StoredSnooze) => ({ role: s.role, minutes: s.minutes, at: new Date(s.at) })),
  };
}

const actor = (userId: string | null, lineUserId: string | null, names: ReadonlyMap<string, string>): Actor | null => {
  if (userId) return { type: 'user', id: userId, name: names.get(userId) ?? '' };
  if (lineUserId) return { type: 'line', id: lineUserId, name: '' };
  return null;
};

export function roundRecordDto(row: RoundRecordRow, names: ReadonlyMap<string, string>, now: Date): RoundRecord {
  const claim = row.claimedByLineUserId && row.claimedAt
    ? { lineUserId: row.claimedByLineUserId, name: '', at: row.claimedAt.toISOString(),
      active: claimStatus({ lineUserId: row.claimedByLineUserId, at: row.claimedAt }, now) === 'active' }
    : null;
  return {
    outcome: row.outcome,
    outcomeAt: row.outcomeAt?.toISOString() ?? null,
    by: row.outcome === 'missed' ? { type: 'system', id: null, name: '' } : actor(row.byUserId, row.byLineUserId, names),
    via: row.via,
    skipReason: row.skipReason,
    snoozes: row.snoozes.map((s) => ({
      role: s.role, minutes: s.minutes, at: s.at,
      by: actor(s.byUserId, s.byLineUserId, names) ?? { type: 'system', id: null, name: '' },
    })),
    claim,
  };
}

/** User ids a record mentions, so names can be loaded in one query. */
export const userIdsOf = (rows: readonly RoundRecordRow[]) => [...new Set(rows.flatMap((r) => [
  r.byUserId, ...r.snoozes.map((s) => s.byUserId),
]).filter((x): x is string => typeof x === 'string'))];

/** A written message with the step it belongs to. */
export interface StepNotification extends SentNotification { step: string }

/** Who a message reached, by name: a member, the patient's own LINE, or the care group (FR-D2-1, FR-D3-1). */
export function stepNotificationDto(
  n: NotificationRow, names: { users: ReadonlyMap<string, string>; patient: string; group: string },
): StepNotification {
  const [kind, id = ''] = n.person.split(':');
  const recipientName = kind === 'user' ? names.users.get(id) ?? '' : kind === 'patient' ? names.patient : names.group;
  return {
    step: n.step, channel: n.channel, recipientKind: n.recipientKind, recipientName, status: n.status, sentAt: n.sentAt?.toISOString() ?? null,
  };
}

/** User ids among the people messages reached, so names can be loaded in one query. */
export const userIdsOfSent = (rows: readonly NotificationRow[]) =>
  [...new Set(rows.filter((n) => n.person.startsWith('user:')).map((n) => n.person.slice('user:'.length)))];

export interface RoundExtras {
  pills: number;
  slot: number | null;
  record: RoundRecord | null;
  /** messages written for this round (any step) */
  sent: readonly StepNotification[];
}

export function roundViewDto(v: RoundView, steps: readonly EscalationStep[], now: Date, x: RoundExtras): RoundViewDto {
  return {
    date: v.date,
    round: v.round,
    start: v.start.toISOString(),
    closeAt: v.closeAt.toISOString(),
    state: v.state,
    minutesLate: v.minutesLate,
    pills: x.pills,
    slot: x.slot,
    steps: steps.map((s) => ({
      kind: s.kind, at: s.at.toISOString(), time: s.time, suppressed: s.suppressed, fired: stepFired(s, now),
      notifications: x.sent.filter((n) => n.step === s.kind).map(({ step: _step, ...dto }) => dto),
    })),
    snoozedUntil: v.snoozedUntil?.toISOString() ?? null,
    record: x.record,
  };
}
