/** TanStack Query hooks: the only way components read or change data (AGENTS.md). */
import { useCallback } from 'react';
import {
  useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient, type QueryClient,
} from '@tanstack/react-query';
import type {
  AppDeviceCommand, DeviceClaimBody, PasswordResetBody, UpdatePatientBody, RefillStep, CreateInviteBody, CreatePatientBody, DateKey, LoginBody, Me, MedicationBody, RegisterBody, RoundKey, SettingsPatch, SkipReason,
} from '@yajai/contract';
import { currentEndpoint, pushSupport, subscribeBrowser, unsubscribeBrowser } from '../push';
import type { LineCodeTarget } from './client';
import { keys, patientScoped } from './keys';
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

/** Static per server: fetched once per page load (FR-AUTH-2). */
export function useAuthConfig() {
  const api = useApi();
  return useQuery({ queryKey: keys.authConfig, queryFn: () => api.authConfig(), staleTime: Infinity });
}

export function useRequestPasswordReset() {
  const api = useApi();
  return useMutation({ mutationFn: (email: string) => api.requestPasswordReset(email) });
}

export function useResetPassword() {
  const api = useApi();
  const qc = useQueryClient();
  // the server ends every session of that user; if it was this browser's, `me` now answers 401
  return useMutation({ mutationFn: (body: PasswordResetBody) => api.resetPassword(body), onSuccess: () => qc.invalidateQueries({ queryKey: keys.me }) });
}

export function usePatients(enabled = true) {
  const api = useApi();
  return useQuery({ queryKey: keys.patients, queryFn: () => api.listPatients(), enabled });
}

export function useCreatePatient() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({ mutationFn: (b: CreatePatientBody) => api.createPatient(b), onSuccess: () => qc.invalidateQueries({ queryKey: keys.patients }) });
}

export function useUpdatePatient(id: string) {
  const api = useApi();
  const qc = useQueryClient();
  const changed = usePatientChanged(id);
  return useMutation({
    mutationFn: (v: { body: UpdatePatientBody; key: string }) => api.updatePatient(id, v.body, v.key),
    onSettled: () => { changed(); void qc.invalidateQueries({ queryKey: keys.patients }); },
  });
}

/** FR-SET-5: everything cached about the patient goes with it. */
export function useDeletePatient(id: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { confirmName: string; key: string }) => api.deletePatient(id, v.confirmName, v.key),
    onSuccess: () => {
      qc.removeQueries({ predicate: patientScoped(id) });
      void qc.invalidateQueries({ queryKey: keys.patients });
    },
  });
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

/**
 * After any change to a patient, refetch everything cached about that patient. The refetch is not awaited:
 * TanStack Query runs a `mutate(…, { onSuccess })` callback only while the calling component is mounted, and
 * a refetch can unmount it first (the edited medication gets a new id, a removed member leaves the list), so
 * the toast and navigation in those callbacks would silently never run.
 */
function usePatientChanged(id: string) {
  const qc = useQueryClient();
  return () => { void qc.invalidateQueries({ predicate: patientScoped(id) }); };
}

/**
 * A round action. `key` is made once per press: a network retry of the same press is answered from the
 * server's stored result, so the action is recorded once.
 */
export type RoundAction = { kind: 'confirm' } | { kind: 'take' } | { kind: 'snooze' } | { kind: 'skip'; reason: SkipReason };

export function useRoundAction(id: string, date: DateKey, round: RoundKey) {
  const api = useApi();
  const changed = usePatientChanged(id);
  return useMutation({
    mutationFn: ({ action, key }: { action: RoundAction; key: string }) => {
      switch (action.kind) {
        case 'confirm': return api.confirm(id, date, round, key);
        case 'take': return api.take(id, date, round, key);
        case 'snooze': return api.snooze(id, date, round, key);
        case 'skip': return api.skip(id, date, round, action.reason, key);
      }
    },
    onSettled: changed,
  });
}

export function useAckUrgent(id: string) {
  const api = useApi();
  const changed = usePatientChanged(id);
  return useMutation({ mutationFn: (v: { lastMissedRound: string; key: string }) => api.ackUrgent(id, v.lastMissedRound, v.key), onSettled: changed });
}

export function useToday(id: string) {
  const api = useApi();
  return useQuery({ queryKey: keys.today(id), queryFn: () => api.today(id), refetchInterval: POLL_MS });
}

export function useMedications(id: string) {
  const api = useApi();
  return useQuery({ queryKey: keys.medications(id), queryFn: () => api.medications(id) });
}

/** Add (`medId` null) or edit a medication. */
export function useSaveMedication(id: string, medId: string | null) {
  const api = useApi();
  const changed = usePatientChanged(id);
  return useMutation({
    mutationFn: (v: { body: MedicationBody; key: string }) =>
      (medId ? api.updateMedication(medId, v.body, v.key) : api.addMedication(id, v.body, v.key)),
    onSettled: changed,
  });
}

export function useDeleteMedication(id: string) {
  const api = useApi();
  const changed = usePatientChanged(id);
  return useMutation({ mutationFn: (v: { medId: string; key: string }) => api.deleteMedication(v.medId, v.key), onSettled: changed });
}

export function useSettings(id: string) {
  const api = useApi();
  return useQuery({ queryKey: keys.settings(id), queryFn: () => api.settings(id) });
}

export function usePatchSettings(id: string) {
  const api = useApi();
  const qc = useQueryClient();
  const changed = usePatientChanged(id);
  return useMutation({
    mutationFn: (v: { patch: SettingsPatch; key: string }) => api.patchSettings(id, v.patch, v.key),
    onSuccess: (s) => qc.setQueryData(keys.settings(id), s),
    onSettled: () => { changed(); void qc.invalidateQueries({ queryKey: keys.patients }); },
  });
}

export function useHistory(id: string, from: DateKey, to: DateKey) {
  const api = useApi();
  return useQuery({ queryKey: keys.history(id, from, to), queryFn: () => api.history(id, from, to) });
}

export function useActivity(id: string) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: keys.activity(id),
    queryFn: ({ pageParam }) => api.activity(id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

export function useMembers(id: string) {
  const api = useApi();
  return useQuery({ queryKey: keys.members(id), queryFn: () => api.members(id) });
}

export function useCreateInvite(id: string) {
  const api = useApi();
  return useMutation({ mutationFn: (body: CreateInviteBody) => api.createInvite(id, body) });
}

export function useRemoveMember(id: string) {
  const api = useApi();
  const changed = usePatientChanged(id);
  return useMutation({ mutationFn: (v: { userId: string; key: string }) => api.removeMember(id, v.userId, v.key), onSettled: changed });
}

export function useMemberResetLink(id: string) {
  const api = useApi();
  return useMutation({ mutationFn: (userId: string) => api.memberResetLink(id, userId) });
}

export function useAcceptInvite() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { token: string; key: string }) => api.acceptInvite(v.token, v.key),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.patients }),
  });
}

export function useHistoryCsv(id: string) {
  const api = useApi();
  return useMutation({ mutationFn: (v: { from: DateKey; to: DateKey }) => api.historyCsv(id, v.from, v.to) });
}

/** While the wizard waits for the device to reach a slot, ask every 1.5 s (FR-REF-1). */
export const DEVICE_WAIT_POLL_MS = 1500;

export function useClaimDevice() {
  const api = useApi();
  return useMutation({ mutationFn: (body: DeviceClaimBody) => api.claimDevice(body) });
}

/** The pairing countdown: asks until the button press arrives or the 60 s run out (FR-PAIR-3). */
export function usePairing(pairingId: string | null) {
  const api = useApi();
  return useQuery({
    queryKey: keys.pairing(pairingId ?? ''),
    queryFn: () => api.pairing(pairingId ?? ''),
    enabled: pairingId !== null,
    refetchInterval: (q) => (q.state.data?.status === 'waiting' ? DEVICE_WAIT_POLL_MS : false),
  });
}

/** A device was paired to the patient: their cards and settings show it. */
export function useDevicePaired(id: string) {
  const qc = useQueryClient();
  // stable, so a screen can call it from an effect
  return useCallback(() => {
    void qc.invalidateQueries({ predicate: patientScoped(id) });
    void qc.invalidateQueries({ queryKey: keys.patients });
  }, [qc, id]);
}

export function useUnpairDevice(id: string) {
  const api = useApi();
  const qc = useQueryClient();
  const changed = usePatientChanged(id);
  return useMutation({
    mutationFn: (key: string) => api.unpairDevice(id, key),
    onSettled: () => { changed(); void qc.invalidateQueries({ queryKey: keys.patients }); },
  });
}

export function useDeviceCommand(id: string) {
  const api = useApi();
  return useMutation({ mutationFn: (v: { type: AppDeviceCommand; key: string }) => api.deviceCommand(id, v.type, v.key) });
}

export function useSlots(id: string) {
  const api = useApi();
  return useQuery({ queryKey: keys.slots(id), queryFn: () => api.slots(id) });
}

export function useRefill(id: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.refill(id),
    queryFn: () => api.refill(id),
    refetchInterval: (q) => {
      const s = q.state.data;
      return s && !s.deviceReady ? DEVICE_WAIT_POLL_MS : false;
    },
  });
}

export function useRefillStep(id: string) {
  const api = useApi();
  const qc = useQueryClient();
  const changed = usePatientChanged(id);
  return useMutation({
    mutationFn: (v: { step: RefillStep; key: string }) => api.refillStep(id, v.step, v.key),
    onSuccess: (session) => qc.setQueryData(keys.refill(id), session),
    onSettled: changed,
  });
}

/** `waitMs`: while a code is on screen, check often so the row turns "เชื่อมแล้ว" soon after the code is typed. */
export function useLineStatus(id: string, waitMs?: number) {
  const api = useApi();
  return useQuery({ queryKey: keys.line(id), queryFn: () => api.lineStatus(id), ...(waitMs ? { refetchInterval: waitMs } : {}) });
}

/** A new code per press: codes are one-time and expire in 10 minutes (FR-LINE-1). */
export function useLineLinkCode() {
  const api = useApi();
  return useMutation({ mutationFn: (target: LineCodeTarget | null) => api.lineLinkCode(target) });
}

export function useUnlinkLineGroup(id: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => api.unlinkLineGroup(id, key),
    onSettled: () => { void qc.invalidateQueries({ queryKey: keys.line(id) }); void qc.invalidateQueries({ queryKey: keys.patients }); },
  });
}

/** Push on this browser: whether the server offers it, what the browser can do, and whether it is on. */
export function usePushState() {
  const api = useApi();
  return useQuery({
    queryKey: keys.push,
    queryFn: async () => {
      const vapidKey = await api.vapidKey();
      return { vapidKey, support: pushSupport(), endpoint: vapidKey ? await currentEndpoint() : null };
    },
  });
}

export function useEnablePush() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { vapidKey: string; key: string }) => api.savePushSubscription(await subscribeBrowser(v.vapidKey), v.key),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.push }),
  });
}

export function useDisablePush() {
  const api = useApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (key: string) => {
      const endpoint = await unsubscribeBrowser();
      if (endpoint) await api.deletePushSubscription(endpoint, key);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.push }),
  });
}
