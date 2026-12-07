/** Query keys, in one place so the hooks and the query client agree. */
import type { DateKey, RoundKey } from '@yajai/contract';

export const keys = {
  me: ['me'] as const,
  authConfig: ['auth-config'] as const,
  patients: ['patients'] as const,
  today: (id: string) => ['today', id] as const,
  round: (id: string, date: DateKey, round: RoundKey) => ['round', id, date, round] as const,
  medications: (id: string) => ['medications', id] as const,
  settings: (id: string) => ['settings', id] as const,
  history: (id: string, from: DateKey, to: DateKey) => ['history', id, from, to] as const,
  activity: (id: string) => ['activity', id] as const,
  members: (id: string) => ['members', id] as const,
  slots: (id: string) => ['slots', id] as const,
  refill: (id: string) => ['refill', id] as const,
  pairing: (pairingId: string) => ['pairing', pairingId] as const,
  line: (id: string) => ['line', id] as const,
  push: ['push'] as const,
};

/** Everything about one patient that a change can touch (rounds, meds, history, settings, members). */
export const patientScoped = (id: string) => (q: { queryKey: readonly unknown[] }) => q.queryKey[1] === id;
