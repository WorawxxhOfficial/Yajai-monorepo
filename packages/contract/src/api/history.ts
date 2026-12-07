/** History grid, adherence, activity feed and CSV export (FR-HIS, BRD 4.9, 9.2). */
import { z } from 'zod';
import { DateKeySchema, InstantSchema, RoundKeySchema, RoundStateSchema } from '../primitives';
import { pageOf } from './common';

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

export const ActivityKindSchema = z.enum(['round', 'urgent', 'medication', 'refill', 'settings', 'member']);

export const ActivityItemSchema = z.object({
  id: z.string(),
  kind: ActivityKindSchema,
  at: InstantSchema,
  /** Thai, ready to show */
  title: z.string(),
  detail: z.string(),
  tone: z.enum(['ok', 'late', 'confirmed', 'skipped', 'missed', 'urgent', 'info']),
  link: z.object({ date: DateKeySchema, round: RoundKeySchema }).nullable(),
});
export type ActivityItem = z.infer<typeof ActivityItemSchema>;

export const ActivityPageSchema = pageOf(ActivityItemSchema);
