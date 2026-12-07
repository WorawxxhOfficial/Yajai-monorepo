/**
 * Escalation settings and limits (BRD 4.3–4.8, table `escalation_settings`).
 * The numbers live here once; `packages/domain` applies them.
 */
import { z } from 'zod';
import { ClockTimeSchema } from './primitives';

export const STEP_KINDS = ['device', 'repeat', 'caregiver', 'group', 'final', 'close'] as const;
export const StepKindSchema = z.enum(STEP_KINDS);
export type StepKind = z.infer<typeof StepKindSchema>;

/** Group delay choices offered in settings (FR-SET-3). */
export const GROUP_DELAYS = [20, 30, 45] as const;

export const EscalationSettingsSchema = z.object({
  /** minutes after round start */
  repeatPatient: z.number().int().min(1).max(120),
  caregiver: z.number().int().min(1).max(120),
  group: z.union([z.literal(20), z.literal(30), z.literal(45)]),
  finalCaregiver: z.number().int().min(1).max(180),
  /** auto-close after this many minutes (or 30 minutes before the next round, whichever is first) */
  close: z.number().int().min(30).max(240),
  /** no group alerts in this window; it may wrap past midnight */
  nightStart: ClockTimeSchema,
  nightEnd: ClockTimeSchema,
  /** group messages show only the round and pill count (BRD 4.3 rule 6) */
  hideDrugNames: z.boolean(),
  /** short group message when a round is taken (BRD 4.3 rule 5) */
  notifyGroupOnTaken: z.boolean(),
  /** "low stock" when this many rounds with meds or fewer are left (BRD 4.8) */
  lowStockRounds: z.number().int().min(1).max(28),
});
export type EscalationSettings = z.infer<typeof EscalationSettingsSchema>;

export const DEFAULT_ESCALATION: EscalationSettings = {
  repeatPatient: 10,
  caregiver: 20,
  group: 30,
  finalCaregiver: 60,
  close: 120,
  nightStart: '22:00',
  nightEnd: '06:00',
  hideDrugNames: true,
  notifyGroupOnTaken: false,
  lowStockRounds: 6,
};

/** Who receives notifications. */
export const RecipientKindSchema = z.enum(['patient', 'caregiver', 'group']);
export type RecipientKind = z.infer<typeof RecipientKindSchema>;

/** Per-round reminder caps per recipient (BRD 4.3 rule 4). Close-out messages do not count. */
export const ALERT_CAPS: Record<RecipientKind, number> = { patient: 2, caregiver: 3, group: 1 };

/** Snooze rules per role (BRD 4.4). */
export const SNOOZE_RULES = {
  patient: { minutes: 10, maxPerRound: 2 },
  caregiver: { minutes: 15, maxPerRound: 1 },
} as const;
export type SnoozeRole = keyof typeof SNOOZE_RULES;

/** Minutes after round start that still count as on time (BRD 4.1). */
export const ON_TIME_MINUTES = 30;
/** Minutes before the next round at which a round closes at the latest (BRD 4.2). */
export const CLOSE_BEFORE_NEXT_MINUTES = 30;
/** Minimum gap between rounds in a schedule (FR-SET-2). */
export const MIN_ROUND_GAP_MINUTES = 60;
/** A group claim lapses after this many minutes without a confirm (BRD 4.5). */
export const CLAIM_RELEASE_MINUTES = 30;
/** Urgent alerts repeat every 60 minutes, at most twice (BRD 4.6). */
export const URGENT_RENOTIFY_MINUTES = 60;
export const URGENT_RENOTIFY_MAX = 2;
/** Pills left in the tray longer than this notify caregivers once (BRD 4.7). */
export const TRAY_TIMEOUT_MINUTES = 10;
/** A missed round can be backfilled as confirmed for this long after it closed (BRD 4.1). */
export const BACKFILL_WINDOW_HOURS = 24;
/** Patients can take pills early, up to this many minutes before the round (FR-P-1). */
export const TAKE_EARLY_MINUTES = 30;
/** A device is offline when it has not reported status for this long (BRD 10). */
export const DEVICE_OFFLINE_AFTER_MINUTES = 3;
/** The overview banner shows "offline" after this long (FR-D1-4). */
export const DEVICE_OFFLINE_BANNER_MINUTES = 10;
