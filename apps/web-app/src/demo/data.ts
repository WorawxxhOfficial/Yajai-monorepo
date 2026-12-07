/**
 * Demo data holder (VITE_DEMO=1 only). One copy in memory, saved to localStorage, shared by the demo
 * `ApiClient` and the screens that phase 2 moves onto the API.
 */
import { DateKeySchema } from '@yajai/contract';
import { z } from 'zod';
import { makeSeed, type AppData } from './seed';

const STORAGE_KEY = 'yajai-web-app-v3';

/** Enough of the saved shape to trust it; anything else starts fresh. */
const SavedSchema = z.object({
  seedDate: DateKeySchema,
  clockMin: z.number().int().min(0).max(1439),
  activePatientId: z.string(),
  patients: z.array(z.object({ id: z.string() }).passthrough()).min(1),
}).passthrough();

function load(): AppData {
  const fresh = makeSeed();
  let raw: string | null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch (err) {
    console.warn('Demo data: localStorage is not available, keeping data in memory', err);
    return fresh;
  }
  if (!raw) return fresh;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (err) {
    console.warn('Demo data: saved data is not JSON, starting fresh', err);
    return fresh;
  }
  const saved = SavedSchema.safeParse(json);
  // sample data is anchored to today; start over on a new day
  // the demo writes this shape itself; the schema above rejects anything else
  return saved.success && saved.data.seedDate === fresh.seedDate ? (saved.data as unknown as AppData) : fresh;
}

function save(d: AppData) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(d));
  } catch (err) {
    console.warn('Demo data: could not save, keeping data in memory', err);
  }
}

let data: AppData = load();
const listeners = new Set<() => void>();

export const demoData = {
  get: () => data,
  set: (update: (d: AppData) => AppData) => {
    data = update(data);
    save(data);
    listeners.forEach((l) => l());
  },
  subscribe: (l: () => void) => {
    listeners.add(l);
    return () => { listeners.delete(l); };
  },
};
