/** Query keys, in one place so the hooks and the query client agree. */
import type { DateKey, RoundKey } from '@yajai/contract';

export const keys = {
  me: ['me'] as const,
  patients: ['patients'] as const,
  today: (id: string) => ['today', id] as const,
  round: (id: string, date: DateKey, round: RoundKey) => ['round', id, date, round] as const,
};
