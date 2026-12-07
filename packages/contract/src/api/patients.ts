/** Patients, members and invites (FR-ONB, FR-SET-1, FR-SET-5, BRD 9.2). */
import { z } from 'zod';
import { AppRoleSchema } from '../permissions';
import { DeviceIdSchema, InstantSchema, ScheduleSchema, UuidSchema } from '../primitives';

const PHONE = /^[0-9+\- ]{6,20}$/;

/** Device as shown on overview cards and settings (FR-D1-1, FR-SET-4). */
export const DeviceSummarySchema = z.object({
  id: DeviceIdSchema,
  online: z.boolean(),
  lastSeenAt: InstantSchema.nullable(),
  fw: z.string().nullable(),
  slot: z.number().int().min(0).max(28).nullable(),
  trayHasPills: z.boolean(),
});
export type DeviceSummary = z.infer<typeof DeviceSummarySchema>;

export const PatientSchema = z.object({
  id: UuidSchema,
  displayName: z.string(),
  /** one or two characters for the avatar */
  initial: z.string(),
  age: z.number().int().nullable(),
  phone: z.string().nullable(),
  schedule: ScheduleSchema,
  /** the caller's role on this patient */
  myRole: AppRoleSchema,
  /** only returned to caregivers (FR-ONB-2); null when empty or hidden */
  healthNote: z.string().nullable(),
  device: DeviceSummarySchema.nullable(),
  /** name of the linked LINE group, null when not linked */
  lineGroupName: z.string().nullable(),
  createdAt: InstantSchema,
});
export type Patient = z.infer<typeof PatientSchema>;

export const PatientListSchema = z.object({ items: z.array(PatientSchema) });

export const CreatePatientBodySchema = z.object({
  displayName: z.string().trim().min(1).max(60),
  initial: z.string().trim().min(1).max(2).optional(),
  age: z.number().int().min(0).max(130).optional(),
  phone: z.string().trim().regex(PHONE).optional(),
  healthNote: z.string().trim().max(1000).optional(),
  schedule: ScheduleSchema.optional(),
  /** consent to store the data is required (FR-ONB-2) */
  consent: z.literal(true),
  /** "ฉันกินยาเอง": the creator is the patient and also a caregiver of themselves (FR-ONB-1) */
  self: z.boolean().default(false),
});
export type CreatePatientBody = z.input<typeof CreatePatientBodySchema>;

export const UpdatePatientBodySchema = z.object({
  displayName: z.string().trim().min(1).max(60).optional(),
  initial: z.string().trim().min(1).max(2).optional(),
  age: z.number().int().min(0).max(130).nullable().optional(),
  phone: z.string().trim().regex(PHONE).nullable().optional(),
  healthNote: z.string().trim().max(1000).nullable().optional(),
});
export type UpdatePatientBody = z.infer<typeof UpdatePatientBodySchema>;

/** Deleting a patient needs the name typed again (FR-SET-5). */
export const DeletePatientBodySchema = z.object({ confirmName: z.string().min(1).max(60) });

export const MemberSchema = z.object({
  userId: UuidSchema,
  displayName: z.string(),
  role: AppRoleSchema,
  relation: z.string().nullable(),
  lineLinked: z.boolean(),
  isMe: z.boolean(),
});
export type Member = z.infer<typeof MemberSchema>;

export const MembersResponseSchema = z.object({
  items: z.array(MemberSchema),
  /** group members are known only by LINE display name */
  lineGroup: z.object({ name: z.string(), linkedAt: InstantSchema }).nullable(),
});
export type MembersResponse = z.infer<typeof MembersResponseSchema>;

export const INVITE_DAYS = 7;

export const CreateInviteBodySchema = z.object({
  role: AppRoleSchema.default('caregiver'),
  relation: z.string().trim().max(40).optional(),
});
export type CreateInviteBody = z.input<typeof CreateInviteBodySchema>;
export const InviteSchema = z.object({ url: z.url(), expiresAt: InstantSchema });

/** Most patients one account can belong to (BRD 15 Q16); the overview is not paginated. */
export const PATIENTS_PER_USER_MAX = 50;

export const InviteParamsSchema = z.object({ token: z.string().min(20).max(200) });
export const MemberParamsSchema = z.object({ id: UuidSchema, userId: UuidSchema });

/** After accepting an invite the app opens this patient. */
export const AcceptInviteResponseSchema = z.object({ patientId: UuidSchema });
