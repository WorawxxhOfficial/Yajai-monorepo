/** TanStack Query hooks: the only way components read or change data (AGENTS.md). */
import { useMutation, useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { CreatePatientBody, DateKey, LoginBody, Me, RegisterBody, RoundKey } from '@yajai/contract';
import { keys } from './keys';
import { useApi } from './provider';

/** Overview data refreshes every 15 s while open and on returning to the tab (FR-D1-5). */
export const POLL_MS = 15_000;


/**
 * The signed-in user changed: drop every other user's cached data. The `me` query itself stays in the
 * cache (the app shell is subscribed to it) and gets the new user, or refetches to a 401 after logout.
 */
export function switchUser(qc: QueryClient, me: Me | null) {
  qc.removeQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] });
  if (me) qc.setQueryData(keys.me, me);
  else void qc.invalidateQueries({ queryKey: keys.me });
}

export function useMe() {
  const api = useApi();
  return useQuery({ queryKey: keys.me, queryFn: () => api.me() });
}

export function useLogin() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({ mutationFn: (b: LoginBody) => api.login(b), onSuccess: (me) => switchUser(qc, me) });
}

export function useRegister() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({ mutationFn: (b: RegisterBody) => api.register(b), onSuccess: (me) => switchUser(qc, me) });
}

export function useLogout() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => api.logout(), onSettled: () => switchUser(qc, null) });
}

export function usePatients() {
  const api = useApi();
  return useQuery({ queryKey: keys.patients, queryFn: () => api.listPatients() });
}

export function useCreatePatient() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({ mutationFn: (b: CreatePatientBody) => api.createPatient(b), onSuccess: () => qc.invalidateQueries({ queryKey: keys.patients }) });
}

export function useTodayMany(ids: readonly string[]) {
  const api = useApi();
  return useQueries({
    queries: ids.map((id) => ({ queryKey: keys.today(id), queryFn: () => api.today(id), refetchInterval: POLL_MS })),
  });
}

export function useRound(id: string, date: DateKey, round: RoundKey) {
  const api = useApi();
  return useQuery({ queryKey: keys.round(id, date, round), queryFn: () => api.round(id, date, round), refetchInterval: POLL_MS });
}

export function useConfirm(id: string, date: DateKey, round: RoundKey) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    // one key per press: a network retry of the same press is answered from the server's stored result
    mutationFn: (idempotencyKey: string) => api.confirm(id, date, round, idempotencyKey),
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: keys.today(id) }),
      qc.invalidateQueries({ queryKey: keys.round(id, date, round) }),
    ]),
  });
}
