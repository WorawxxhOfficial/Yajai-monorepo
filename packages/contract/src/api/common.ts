/** Pieces shared by many endpoints (BRD 9.1). */
import { z } from 'zod';
import { UuidSchema } from '../primitives';

export const API_PREFIX = '/api/v1';

/** Header name for state-changing requests; value is a uuid kept for 24 hours. */
export const IDEMPOTENCY_HEADER = 'idempotency-key';
export const IDEMPOTENCY_TTL_HOURS = 24;

export const IdempotencyHeadersSchema = z.object({ [IDEMPOTENCY_HEADER]: UuidSchema });

export const PAGE_DEFAULT = 20;
export const PAGE_MAX = 100;

export const PageQuerySchema = z.object({
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(PAGE_MAX).default(PAGE_DEFAULT),
});
export type PageQuery = z.infer<typeof PageQuerySchema>;

/** A page of items; `nextCursor` is null on the last page. */
export const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });

export const OkSchema = z.object({ ok: z.literal(true) });

export const PatientParamsSchema = z.object({ id: UuidSchema });
