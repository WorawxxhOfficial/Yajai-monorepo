/**
 * Device simulator (BRD 11): speaks `/device/v1` the way the ESP32 firmware does, so the API can be tested
 * without hardware. Events carry bootId + seq and wait in an offline queue (at most 200, oldest dropped)
 * until the server has them. Integration tests drive it through `app.inject`; run on its own it talks
 * HTTP to a real API:
 *
 *   DEVICE_ID=YJ-7Q3K DEVICE_SECRET=... SERVER_URL=http://localhost:3000 pnpm --filter @yajai/api device-sim
 *
 * On its own it presses the pairing button at once and reaches each refill slot at once.
 */
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import {
  DEVICE_EVENTS_MAX_BATCH, DEVICE_OFFLINE_QUEUE_MAX, DEVICE_PREFIX, DeviceCommandsResponseSchema, DeviceConfigSchema,
  DeviceEventsResponseSchema, DeviceIdSchema, DeviceStatusResponseSchema, type DateKey, type DeviceCommand, type DeviceConfig,
  type DeviceEvent, type RoundKey,
} from '@yajai/contract';
import { required, slotOfRound } from '@yajai/domain';

export interface SimResponse { status: number; body: unknown }
/** One HTTP call to `/device/v1<path>` with the device's Authorization header already set. */
export type SimTransport = (method: 'GET' | 'POST', path: string, auth: string, body?: unknown) => Promise<SimResponse>;

export interface SimOptions {
  deviceId: string;
  secret: string;
  transport: SimTransport;
  now: () => Date;
  /** press the pairing button as soon as the server asks (the CLI does; tests press by hand) */
  autoPress?: boolean;
  /** report each refill slot as reached as soon as the server asks */
  autoRefill?: boolean;
  fw?: string;
}

/** A thrown HTTP refusal: the sim keeps its queue and tries again later, like the firmware. */
export class SimHttpError extends Error {
  constructor(readonly status: number, readonly body: unknown) { super(`device API answered ${status}`); }
}

type EventInput = DeviceEvent extends infer E ? E extends DeviceEvent ? Pick<E, 'type' | 'payload'> : never : never;

export class DeviceSim {
  bootId = '';
  private seq = 0;
  readonly queue: DeviceEvent[] = [];
  /** dropped from a full offline queue since boot */
  dropped = 0;
  config: DeviceConfig | null = null;
  slot = 0;
  refilling = false;
  online = true;
  pendingPairing: { id: string; until: number } | null = null;
  readonly handled: DeviceCommand[] = [];
  autoPress: boolean;
  autoRefill: boolean;

  constructor(private readonly o: SimOptions) {
    this.autoPress = o.autoPress ?? false;
    this.autoRefill = o.autoRefill ?? false;
  }

  private get auth() { return `Device ${this.o.deviceId}:${this.o.secret}`; }

  private async call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
    if (!this.online) throw new SimHttpError(0, 'offline');
    const res = await this.o.transport(method, `${DEVICE_PREFIX}${path}`, this.auth, body);
    if (res.status !== 200) throw new SimHttpError(res.status, res.body);
    return res.body;
  }

  /** Power on: a new bootId restarts seq at 0; queued events keep their old bootId. */
  async boot(): Promise<void> {
    this.bootId = randomBytes(6).toString('hex');
    this.seq = 0;
    await this.fetchConfig();
  }

  async fetchConfig(): Promise<DeviceConfig> {
    this.config = DeviceConfigSchema.parse(await this.call('GET', '/config'));
    return this.config;
  }

  /** The 60-second heartbeat; fetches the config again when the server says it changed. */
  async sendStatus(trayHasPills = false): Promise<void> {
    const body = {
      fw: this.o.fw ?? 'sim-1.0.0', slot: this.slot, trayHasPills, rssi: -55, uptime: 60, configVersion: this.config?.configVersion ?? 0,
    };
    const res = DeviceStatusResponseSchema.parse(await this.call('POST', '/status', body));
    if (res.refetchConfig) await this.fetchConfig();
  }

  /** Record an event and try to send the queue. */
  async emit(e: EventInput): Promise<void> {
    // spreading one member of the union loses the type-payload link for TypeScript; the shape is that member
    this.queue.push({ ...e, bootId: this.bootId, seq: this.seq++, at: this.o.now().toISOString() } as DeviceEvent);
    while (this.queue.length > DEVICE_OFFLINE_QUEUE_MAX) {
      this.queue.shift();
      this.dropped++;
    }
    await this.flush();
  }

  /** Send queued events in batches; whatever fails stays queued. */
  async flush(): Promise<{ accepted: number; duplicates: number }> {
    const total = { accepted: 0, duplicates: 0 };
    if (!this.online) return total;
    while (this.queue.length > 0) {
      const batch = this.queue.slice(0, DEVICE_EVENTS_MAX_BATCH);
      const res = DeviceEventsResponseSchema.parse(await this.call('POST', '/events', { events: batch }));
      this.queue.splice(0, batch.length);
      total.accepted += res.accepted;
      total.duplicates += res.duplicates;
    }
    return total;
  }

  /** One long-poll; each command is carried out, then acknowledged. */
  async poll(waitSeconds = 0): Promise<DeviceCommand[]> {
    const { commands } = DeviceCommandsResponseSchema.parse(await this.call('GET', `/commands?wait=${waitSeconds}`));
    for (const c of commands) {
      await this.carryOut(c);
      this.handled.push(c);
      await this.call('POST', `/commands/${c.id}/ack`, { result: 'ok' });
    }
    return commands;
  }

  private async carryOut(c: DeviceCommand): Promise<void> {
    switch (c.type) {
      case 'pair_confirm':
        this.pendingPairing = { id: c.payload.pairingId, until: this.o.now().getTime() + c.payload.seconds * 1000 };
        if (this.autoPress) await this.pressButton();
        return;
      case 'refill_goto':
        this.refilling = true;
        this.slot = c.payload.slot;
        if (this.autoRefill) await this.emit({ type: 'refill_slot_ready', payload: { slot: c.payload.slot } });
        return;
      case 'refill_end': this.refilling = false; return;
      case 'reload_config': await this.fetchConfig(); return;
      case 'home':
        this.slot = 0;
        await this.emit({ type: 'homed', payload: {} });
        return;
      case 'dispense': await this.dispense(c.payload.date, c.payload.round, false); return;
      case 'skip_slot': case 'snooze_until': case 'test_sound': return;
    }
  }

  /** The physical button. During a pairing window it confirms the pairing (FR-PAIR-2). */
  async pressButton(): Promise<boolean> {
    const p = this.pendingPairing;
    this.pendingPairing = null;
    if (!p || this.o.now().getTime() > p.until) return false;
    await this.emit({ type: 'pair_confirmed', payload: { pairingId: p.id } });
    return true;
  }

  /** Turn to the round's slot and drop its pills into the tray. */
  async dispense(date: DateKey, round: RoundKey, byButton: boolean): Promise<number> {
    const start = required(this.config?.cycleStartDate, 'the device has no refill cycle');
    const slot = required(slotOfRound(start, date, round), `no slot for ${date} ${round}`);
    this.slot = slot;
    await this.emit({ type: 'dispensed', payload: { date, round, slot, byButton } });
    return slot;
  }
}

/** HTTP transport for running against a real API. */
export const httpTransport = (base: string): SimTransport => async (method, path, auth, body) => {
  const res = await fetch(`${base.replace(/\/$/, '')}${path}`, {
    method,
    headers: { authorization: auth, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

async function runCli(): Promise<void> {
  const env = z.object({ DEVICE_ID: DeviceIdSchema, DEVICE_SECRET: z.string().min(43), SERVER_URL: z.string().url() }).parse(process.env);
  const sim = new DeviceSim({
    deviceId: env.DEVICE_ID, secret: env.DEVICE_SECRET, transport: httpTransport(env.SERVER_URL),
    now: () => new Date(), autoPress: true, autoRefill: true,
  });
  await sim.boot();
  let lastStatus = 0;
  for (;;) {
    try {
      if (Date.now() - lastStatus >= 60_000) {
        await sim.sendStatus();
        lastStatus = Date.now();
      }
      await sim.flush();
      for (const c of await sim.poll(25)) console.warn(`[device-sim] ${c.type} ${JSON.stringify(c.payload)}`);
    } catch (err) {
      console.error('[device-sim] request failed, retrying in 5 s:', err instanceof Error ? err.message : err);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
