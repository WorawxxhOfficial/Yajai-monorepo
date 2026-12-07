/**
 * Device authentication (BRD 10): `Authorization: Device <deviceId>:<deviceSecret>`. The database holds only
 * sha256(secret), compared in constant time. Each device may make 120 requests a minute.
 */
import type { FastifyRequest } from 'fastify';
import { DEVICE_RATE_LIMIT_PER_MINUTE, DeviceAuthSchema } from '@yajai/contract';
import { sha256 } from '../crypto';
import { findDevice, touchDevice, type DeviceRow } from '../db/repositories/devices';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { sameHash } from '../services/pairing';

const WINDOW_MS = 60_000;

/** Fixed-window request counter per device. In memory: the API runs as one instance (BRD 7.1). */
export class DeviceRateLimit {
  private readonly windows = new Map<string, { start: number; count: number }>();

  /** Count one request; false when the device is over its limit for this minute. */
  hit(deviceId: string, now: number): boolean {
    const w = this.windows.get(deviceId);
    if (!w || now - w.start >= WINDOW_MS) {
      this.windows.set(deviceId, { start: now, count: 1 });
      if (this.windows.size > 10_000) this.prune(now);
      return true;
    }
    w.count++;
    return w.count <= DEVICE_RATE_LIMIT_PER_MINUTE;
  }

  private prune(now: number): void {
    for (const [id, w] of this.windows) if (now - w.start >= WINDOW_MS) this.windows.delete(id);
  }
}

/** The calling device, or UNAUTHENTICATED; over the limit is RATE_LIMITED. A good request marks it seen. */
export async function requireDevice(deps: Deps, limit: DeviceRateLimit, req: FastifyRequest): Promise<DeviceRow> {
  const header = DeviceAuthSchema.safeParse(req.headers.authorization);
  if (!header.success) throw new AppError('UNAUTHENTICATED');
  const [id, secret] = header.data.slice('Device '.length).split(':');
  const device = id ? await findDevice(deps.database.db, id) : null;
  if (!device || !secret || !sameHash(sha256(secret), device.secretHash)) throw new AppError('UNAUTHENTICATED');
  const now = deps.clock.now();
  if (!limit.hit(device.id, now.getTime())) throw new AppError('RATE_LIMITED');
  await touchDevice(deps.database.db, device.id, now);
  return device;
}
