/** Queueing commands for a device (BRD 10). Every command has an expiry; an expired command is never sent. */
import type { DeviceCommandType } from '@yajai/contract';
import type { Db } from '../db/client';
import { insertCommand } from '../db/repositories/devices';
import type { Deps } from '../deps';

/** How long each command stays worth doing. */
export const COMMAND_TTL_SECONDS: Record<DeviceCommandType, number> = {
  dispense: 120, pair_confirm: 60, refill_goto: 300, refill_end: 300, skip_slot: 3600, snooze_until: 1800,
  home: 300, test_sound: 120, reload_config: 3600,
};

/**
 * Commands queued inside one transaction. The caller wakes the devices' long-polls after the commit
 * (`wakeAll`), so the woken poll sees the new rows.
 */
export class CommandQueue {
  private readonly devices = new Set<string>();

  constructor(private readonly deps: Deps) {}

  async send(tx: Db, deviceId: string, type: DeviceCommandType, payload: Record<string, unknown>, ttlSeconds = COMMAND_TTL_SECONDS[type]) {
    const now = this.deps.clock.now();
    this.devices.add(deviceId);
    return insertCommand(tx, { deviceId, type, payload, expiresAt: new Date(now.getTime() + ttlSeconds * 1000), at: now });
  }

  wakeAll(): void {
    for (const id of this.devices) this.deps.deviceWake.notify(id);
  }
}
