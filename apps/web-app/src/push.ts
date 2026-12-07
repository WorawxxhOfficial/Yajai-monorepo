/**
 * The browser side of Web Push (FR-PUSH-1, FR-PUSH-2). Permission is asked only from a button press, never on
 * load. iPhone delivers push only to an app added to the home screen, so there the app first shows how.
 */
import type { PushSubscriptionBody } from '@yajai/contract';
import { PushSubscriptionBodySchema } from '@yajai/contract';
import { m } from './messages';

export type PushSupport = 'ready' | 'needs_install' | 'unsupported' | 'denied';

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent);
const standalone = () => window.matchMedia('(display-mode: standalone)').matches;

/** What this browser can do right now, without asking anything. */
export function pushSupport(): PushSupport {
  if (isIos() && !standalone()) return 'needs_install';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  return Notification.permission === 'denied' ? 'denied' : 'ready';
}

/** The service worker, or null when none is registered (development builds register none). */
async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}

/** The VAPID key as the push manager wants it (base64url → bytes). */
export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** This browser's subscription endpoint, or null when it has none. */
export async function currentEndpoint(): Promise<string | null> {
  const reg = await registration();
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  return sub?.endpoint ?? null;
}

/** Ask permission (call only from a press) and subscribe; throws an Error with Thai text when it cannot. */
export async function subscribeBrowser(vapidKey: string): Promise<PushSubscriptionBody> {
  const reg = await registration();
  if (!reg) throw new Error(m.push.noWorker);
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error(m.push.denied);
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(vapidKey) });
  const parsed = PushSubscriptionBodySchema.safeParse(sub.toJSON());
  if (!parsed.success) throw new Error(m.push.failed);
  return parsed.data;
}

/** Remove this browser's subscription; returns its endpoint so the server can forget it too. */
export async function unsubscribeBrowser(): Promise<string | null> {
  const reg = await registration();
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  if (!sub) return null;
  await sub.unsubscribe();
  return sub.endpoint;
}
