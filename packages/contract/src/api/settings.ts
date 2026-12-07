/** Notification settings and round times (FR-SET-2, FR-SET-3, BRD 9.2). */
import { z } from 'zod';
import { EscalationSettingsSchema } from '../escalation';
import { ScheduleSchema } from '../primitives';

export const SettingsSchema = z.object({
  schedule: ScheduleSchema,
  escalation: EscalationSettingsSchema,
});
export type Settings = z.infer<typeof SettingsSchema>;

/** Only what FR-SET-3 lets caregivers change; ladder minutes stay at their defaults. */
export const SettingsPatchSchema = z.object({
  schedule: ScheduleSchema.optional(),
  escalation: EscalationSettingsSchema.pick({
    group: true, hideDrugNames: true, notifyGroupOnTaken: true, nightStart: true, nightEnd: true, lowStockRounds: true,
  }).partial().strict().optional(),
}).strict();
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;
