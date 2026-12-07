import { useSyncExternalStore } from 'react';
import { ROUND_KEYS, type RoundKey } from '@yajai/contract';

/** Tiny hash router: hash routes work on any static host, Vercel included, without rewrites. */
export type Route =
  | { name: 'overview' }
  | { name: 'round'; patientId: string; date: string; round: RoundKey }
  | { name: 'urgent'; patientId: string }
  | { name: 'meds'; patientId?: string }
  | { name: 'med-edit'; patientId: string; id?: string }
  | { name: 'refill'; patientId?: string }
  | { name: 'history'; patientId?: string }
  | { name: 'settings'; patientId?: string }
  | { name: 'invite'; token: string }
  /** a password reset link from LINE or a teammate (FR-AUTH-4); works signed out */
  | { name: 'reset'; token: string }
  /** onboarding: a new patient in three steps (FR-ONB) */
  | { name: 'add' }
  /** from the sticker QR: `#/pair?d=YJ-7Q3K&c=ABC234` (FR-PAIR-1) */
  | { name: 'pair'; deviceId: string; code: string };

/** Tabs that show one patient at a time; without a patient id they open the first patient. */
export type PatientTab = 'meds' | 'history' | 'settings';

const DATE_KEY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const isRoundKey = (v: string): v is RoundKey => (ROUND_KEYS as readonly string[]).includes(v);

const withPatient = (name: PatientTab, patientId: string | undefined): Route => (patientId ? { name, patientId } : { name });

export function parse(hash: string): Route {
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?');
  const parts = path.split('/').filter(Boolean);
  switch (parts[0]) {
    case 'round':
      if (parts.length === 4 && DATE_KEY.test(parts[2]) && isRoundKey(parts[3])) {
        return { name: 'round', patientId: parts[1], date: parts[2], round: parts[3] };
      }
      return { name: 'overview' };
    case 'urgent': return { name: 'urgent', patientId: parts[1] ?? '' };
    case 'meds':
      if (parts[1] && parts[2] === 'new') return { name: 'med-edit', patientId: parts[1] };
      if (parts[1] && parts[2] === 'edit' && parts[3]) return { name: 'med-edit', patientId: parts[1], id: parts[3] };
      return withPatient('meds', parts[1]);
    case 'refill': return parts[1] ? { name: 'refill', patientId: parts[1] } : { name: 'refill' };
    case 'history': return withPatient('history', parts[1]);
    case 'settings': return withPatient('settings', parts[1]);
    case 'invite': return parts[1] ? { name: 'invite', token: parts[1] } : { name: 'overview' };
    case 'reset': return parts[1] ? { name: 'reset', token: parts[1] } : { name: 'overview' };
    case 'add': return { name: 'add' };
    case 'pair': {
      const q = new URLSearchParams(query);
      return { name: 'pair', deviceId: q.get('d') ?? '', code: q.get('c') ?? '' };
    }
    default: return { name: 'overview' };
  }
}

const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash, () => '');
  return parse(hash);
}

export const go = (path: string) => { window.location.hash = path; };
/** Like `go`, but replaces the current history entry. */
export const redirect = (path: string) => { window.location.replace(`#${path}`); };
export const back = (fallback = '/') => {
  if (window.history.length > 1) window.history.back();
  else go(fallback);
};
