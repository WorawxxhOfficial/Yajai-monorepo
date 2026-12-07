/**
 * Who may do what (BRD 9.4), as data. `can()` in `packages/domain` reads this table;
 * the API checks it on every endpoint, the app only uses it to hide buttons.
 */
import { z } from 'zod';

export const MEMBER_ROLES = ['patient', 'caregiver', 'group'] as const;
export const MemberRoleSchema = z.enum(MEMBER_ROLES);
export type MemberRole = z.infer<typeof MemberRoleSchema>;

/** Roles stored in `patient_members` (group members have no app account). */
export const AppRoleSchema = z.enum(['patient', 'caregiver']);
export type AppRole = z.infer<typeof AppRoleSchema>;

export const ROLE_LABEL: Record<MemberRole, string> = {
  patient: 'ผู้ใช้ยา',
  caregiver: 'ผู้ดูแลหลัก',
  group: 'กลุ่มดูแล',
};

export const ROLE_RIGHTS: Record<MemberRole, string> = {
  patient: 'รับยา · เลื่อนเตือน',
  caregiver: 'ทุกอย่าง รวมถึงข้ามรอบและแก้ตารางยา',
  group: 'รับเรื่อง · ยืนยันได้เมื่อรับเรื่องแล้ว',
};

export const ACTIONS = [
  'view',
  'take',
  'snooze_patient',
  'confirm',
  'snooze_caregiver',
  'skip',
  'backfill',
  'edit_meds',
  'edit_schedule',
  'edit_settings',
  'refill',
  'manage_members',
  'pair_device',
  'delete_patient',
  'claim',
  'ack_urgent',
] as const;
export const ActionSchema = z.enum(ACTIONS);
export type Action = z.infer<typeof ActionSchema>;

/**
 * - `yes`: always allowed for that role (on a patient the user is a member of)
 * - `no`: never allowed
 * - `if_claimer`: allowed only for the group member who holds the claim (BRD 4.5)
 */
export type Grant = 'yes' | 'no' | 'if_claimer';

/** BRD 9.4, one row per action. "view own" for patients is "yes" because membership is checked separately. */
export const PERMISSIONS: Record<Action, Record<MemberRole, Grant>> = {
  view: { patient: 'yes', caregiver: 'yes', group: 'no' },
  take: { patient: 'yes', caregiver: 'no', group: 'no' },
  snooze_patient: { patient: 'yes', caregiver: 'no', group: 'no' },
  confirm: { patient: 'no', caregiver: 'yes', group: 'if_claimer' },
  snooze_caregiver: { patient: 'no', caregiver: 'yes', group: 'no' },
  skip: { patient: 'no', caregiver: 'yes', group: 'no' },
  backfill: { patient: 'no', caregiver: 'yes', group: 'no' },
  edit_meds: { patient: 'no', caregiver: 'yes', group: 'no' },
  edit_schedule: { patient: 'no', caregiver: 'yes', group: 'no' },
  edit_settings: { patient: 'no', caregiver: 'yes', group: 'no' },
  refill: { patient: 'no', caregiver: 'yes', group: 'no' },
  manage_members: { patient: 'no', caregiver: 'yes', group: 'no' },
  pair_device: { patient: 'no', caregiver: 'yes', group: 'no' },
  delete_patient: { patient: 'no', caregiver: 'yes', group: 'no' },
  claim: { patient: 'no', caregiver: 'yes', group: 'yes' },
  ack_urgent: { patient: 'no', caregiver: 'yes', group: 'no' },
};
