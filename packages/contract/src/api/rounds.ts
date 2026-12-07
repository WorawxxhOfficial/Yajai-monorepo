/** Rounds, today's overview, round actions and urgent alerts (FR-D1, FR-D2, FR-D3, BRD 9.2). */
import { z } from 'zod';
import { RecipientKindSchema, StepKindSchema } from '../escalation';
import {
  ActionChannelSchema, DateKeySchema, InstantSchema, RoundKeySchema, RoundOutcomeSchema, RoundStateSchema,
  SkipReasonSchema, UuidSchema,
} from '../primitives';
import { DeviceSummarySchema, PatientSchema } from './patients';

export const RoundParamsSchema = z.object({ id: UuidSchema, date: DateKeySchema, round: RoundKeySchema });
export type RoundParams = z.infer<typeof RoundParamsSchema>;

/** Who recorded something: an app user, a LINE user without an account, or the system. */
export const ActorSchema = z.object({
  type: z.enum(['user', 'line', 'system']),
  /** user id, LINE user id, or null for the system */
  id: z.string().nullable(),
  name: z.string(),
});
export type Actor = z.infer<typeof ActorSchema>;

export const SnoozeSchema = z.object({
  role: z.enum(['patient', 'caregiver']),
  minutes: z.number().int().positive(),
  at: InstantSchema,
  by: ActorSchema,
});
export type Snooze = z.infer<typeof SnoozeSchema>;

export const ClaimSchema = z.object({
  lineUserId: z.string(),
  name: z.string(),
  at: InstantSchema,
  /** false once 30 minutes passed without a confirm (BRD 4.5) */
  active: z.boolean(),
});

/** What happened to a round (table `round_records`). */
export const RoundRecordSchema = z.object({
  outcome: RoundOutcomeSchema.nullable(),
  outcomeAt: InstantSchema.nullable(),
  by: ActorSchema.nullable(),
  via: ActionChannelSchema.nullable(),
  skipReason: SkipReasonSchema.nullable(),
  snoozes: z.array(SnoozeSchema),
  claim: ClaimSchema.nullable(),
});
export type RoundRecord = z.infer<typeof RoundRecordSchema>;

export const NotificationStatusSchema = z.enum(['pending', 'sent', 'failed']);
export const NotificationChannelSchema = z.enum(['device', 'line', 'push']);

/** One message actually sent for a step (table `notifications`). */
export const SentNotificationSchema = z.object({
  channel: NotificationChannelSchema,
  recipientKind: RecipientKindSchema,
  recipientName: z.string(),
  status: NotificationStatusSchema,
  sentAt: InstantSchema.nullable(),
});
export type SentNotification = z.infer<typeof SentNotificationSchema>;

export const RoundStepSchema = z.object({
  kind: StepKindSchema,
  at: InstantSchema,
  /** "HH:MM" Thai time */
  time: z.string(),
  /** group step skipped because of the night window */
  suppressed: z.boolean(),
  fired: z.boolean(),
  notifications: z.array(SentNotificationSchema),
});

export const RoundViewSchema = z.object({
  date: DateKeySchema,
  round: RoundKeySchema,
  start: InstantSchema,
  closeAt: InstantSchema,
  state: RoundStateSchema,
  minutesLate: z.number().int().min(0),
  pills: z.number().int().min(0),
  slot: z.number().int().min(1).max(28).nullable(),
  steps: z.array(RoundStepSchema),
  snoozedUntil: InstantSchema.nullable(),
  record: RoundRecordSchema.nullable(),
});
export type RoundView = z.infer<typeof RoundViewSchema>;

export const UrgentSchema = z.object({
  /** id of the newest missed round ("YYYY-MM-DD_round"); ack is remembered by this id */
  lastMissedRound: z.string(),
  rounds: z.array(z.object({ date: DateKeySchema, round: RoundKeySchema, start: InstantSchema })),
  raisedAt: InstantSchema,
  /** "who has been told so far" (FR-D3-1) */
  notified: z.array(z.string()),
});
export type Urgent = z.infer<typeof UrgentSchema>;

export const StockSchema = z.object({
  remainingRounds: z.number().int().min(0),
  low: z.boolean(),
  refillDueDate: DateKeySchema.nullable(),
});

/** Everything the overview (D1) needs for one patient in one call. */
export const TodayResponseSchema = z.object({
  patient: PatientSchema,
  date: DateKeySchema,
  serverTime: InstantSchema,
  rounds: z.array(RoundViewSchema),
  urgent: UrgentSchema.nullable(),
  device: DeviceSummarySchema.nullable(),
  stock: StockSchema.nullable(),
});
export type TodayResponse = z.infer<typeof TodayResponseSchema>;

export const RoundDetailResponseSchema = z.object({ patient: PatientSchema, round: RoundViewSchema });
export type RoundDetailResponse = z.infer<typeof RoundDetailResponseSchema>;

// ------------------------------------------------------------------ actions

export const ConfirmBodySchema = z.object({}).strict();
export const TakeBodySchema = z.object({}).strict();
export const SnoozeBodySchema = z.object({}).strict();
export const SkipBodySchema = z.object({ reason: SkipReasonSchema }).strict();

/** Every round action answers with the round as it is now. */
export const RoundActionResponseSchema = z.object({ round: RoundViewSchema });

/** Details of a ROUND_ALREADY_CLOSED (409) error: who closed the round and when (FR-D2-5). */
export const RoundClosedDetailsSchema = z.object({ record: RoundRecordSchema });

export const UrgentAckBodySchema = z.object({ lastMissedRound: z.string().min(1).max(40) }).strict();
