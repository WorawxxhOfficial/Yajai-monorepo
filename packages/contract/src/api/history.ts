/** History grid, adherence, activity feed and CSV export (FR-HIS, BRD 4.9, 9.2). */
import { z } from 'zod';
import {
  ActionChannelSchema, DateKeySchema, InstantSchema, RoundKeySchema, RoundOutcomeSchema, RoundStateSchema, SkipReasonSchema,
} from '../primitives';
import { pageOf } from './common';
import { ActorSchema } from './rounds';

export const HISTORY_RANGES = [7, 30] as const;

export const HistoryQuerySchema = z.object({ from: DateKeySchema, to: DateKeySchema })
  .refine((q) => q.from <= q.to, 'from must not be after to')
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < 31, 'at most 31 days');
export type HistoryQuery = z.infer<typeof HistoryQuerySchema>;

export const AdherenceSchema = z.object({
  taken: z.number().int().min(0),
  total: z.number().int().min(0),
  /** null when nothing closed yet; shown as "–" (BRD 4.9) */
  percent: z.number().int().min(0).max(100).nullable(),
});

export const HistoryResponseSchema = z.object({
  from: DateKeySchema,
  to: DateKeySchema,
  /** rounds that have meds, in day order */
  rounds: z.array(RoundKeySchema),
  days: z.array(z.object({
    date: DateKeySchema,
    cells: z.array(z.object({ round: RoundKeySchema, state: RoundStateSchema })),
  })),
  adherence: AdherenceSchema,
  counts: z.record(RoundStateSchema, z.number().int().min(0)),
});
export type HistoryResponse = z.infer<typeof HistoryResponseSchema>;

/**
 * One line of the activity feed (FR-HIS-3). It carries data, not text: the app words it with its
 * messages module, so all UI copy stays in one place.
 */
export const ActivityItemSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('round'),
    id: z.string(),
    at: InstantSchema,
    date: DateKeySchema,
    round: RoundKeySchema,
    outcome: RoundOutcomeSchema,
    by: ActorSchema.nullable(),
    via: ActionChannelSchema.nullable(),
    skipReason: SkipReasonSchema.nullable(),
  }),
  z.object({
    kind: z.enum(['urgent_ack', 'medication_create', 'medication_update', 'medication_delete', 'settings_update']),
    id: z.string(),
    at: InstantSchema,
    by: ActorSchema.nullable(),
    /** the medication name, or the acknowledged streak's round id */
    subject: z.string().nullable(),
  }),
]);
export type ActivityItem = z.infer<typeof ActivityItemSchema>;

export const ActivityPageSchema = pageOf(ActivityItemSchema);

/** Header of the CSV export for the doctor (FR-HIS-4). */
export const HISTORY_CSV_HEADER = ['วันที่', 'รอบ', 'เวลานัด', 'ผล', 'เวลาที่บันทึก', 'ผู้บันทึก', 'ช่องทาง', 'เหตุผลที่ข้าม'] as const;
