/** Health checks and the operator status page (FR-OPS-3, NFR-10). */
import { z } from 'zod';
import { InstantSchema } from '../primitives';

export const HealthResponseSchema = z.object({ ok: z.literal(true), db: z.literal('up') });
export const ReadyResponseSchema = z.object({ ok: z.literal(true), migrations: z.literal('current') });

export const AdminStatusSchema = z.object({
  serverTime: InstantSchema,
  devices: z.object({ total: z.number().int(), online: z.number().int() }),
  notifications24h: z.object({ sent: z.number().int(), failed: z.number().int() }),
  worker: z.object({ lastTickAt: InstantSchema.nullable(), lastTickMs: z.number().nullable(), lagMs: z.number().nullable() }),
});
export type AdminStatus = z.infer<typeof AdminStatusSchema>;
