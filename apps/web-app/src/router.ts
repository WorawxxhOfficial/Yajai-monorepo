import { useSyncExternalStore } from 'react';
import { ROUND_KEYS, type RoundKey } from '@yajai/contract';

/** Tiny hash router: hash routes work on any static host, Vercel included, without rewrites. */
export type Route =
  | { name: 'overview' }
  | { name: 'round'; patientId: string; date: string; round: RoundKey }
  | { name: 'urgent'; patientId: string }
  | { name: 'meds' }
  | { name: 'med-edit'; id?: string }
  | { name: 'refill'; patientId?: string }
  | { name: 'history' }
  | { name: 'settings' };

const DATE_KEY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const isRoundKey = (v: string): v is RoundKey => (ROUND_KEYS as readonly string[]).includes(v);

export function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  switch (parts[0]) {
    case 'round':
      if (parts.length === 4 && DATE_KEY.test(parts[2]) && isRoundKey(parts[3])) {
        return { name: 'round', patientId: parts[1], date: parts[2], round: parts[3] };
      }
      return { name: 'overview' };
    case 'urgent': return { name: 'urgent', patientId: parts[1] ?? '' };
    case 'meds':
      if (parts[1] === 'new') return { name: 'med-edit' };
      if (parts[1] === 'edit' && parts[2]) return { name: 'med-edit', id: parts[2] };
      return { name: 'meds' };
    case 'refill': return parts[1] ? { name: 'refill', patientId: parts[1] } : { name: 'refill' };
    case 'history': return { name: 'history' };
    case 'settings': return { name: 'settings' };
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
export const back = (fallback = '/') => {
  if (window.history.length > 1) window.history.back();
  else go(fallback);
};
