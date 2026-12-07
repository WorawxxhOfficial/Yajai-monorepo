/**
 * Device protocol `/device/v1` (BRD 10). The ESP32 firmware and `device-sim.ts` speak exactly this.
 * Auth header: `Authorization: Device <deviceId>:<deviceSecret>`.
 */
import { z } from 'zod';
import {
  ClockTimeSchema, DateKeySchema, DeviceIdSchema, InstantSchema, RoundKeySchema, ScheduleSchema, UuidSchema,
} from './primitives';

export const DEVICE_PREFIX = '/device/v1';
export const DEVICE_AUTH_SCHEME = 'Device';
/** Requests per minute per device. */
export const DEVICE_RATE_LIMIT_PER_MINUTE = 120;
export const DEVICE_STATUS_INTERVAL_SECONDS = 60;
export const DEVICE_EVENTS_MAX_BATCH = 50;
/** Events the firmware keeps while offline (NFR-9). */
export const DEVICE_OFFLINE_QUEUE_MAX = 200;
export const LONG_POLL_MAX_SECONDS = 25;

export const DeviceAuthSchema = z.string().regex(/^Device YJ-[0-9A-Z]{4}:[A-Za-z0-9_-]{43}$/);

// ------------------------------------------------------------------ config

export const DeviceConfigSchema = z.object({
  configVersion: z.number().int().min(0),
  /** epoch milliseconds, for setting the clock */
  serverTime: z.number().int(),
  schedule: ScheduleSchema,
  /** start date of the current refill cycle, null before the first refill */
  cycleStartDate: DateKeySchema.nullable(),
  /** 28 entries, slot 1 first: pills in the slot (0 = empty, rotate past it) */
  slots: z.array(z.number().int().min(0).max(8)).length(28),
  night: z.object({ start: ClockTimeSchema, end: ClockTimeSchema }),
  /** minutes after round start for the device's own repeat and stop-sound steps */
  repeatAfterMinutes: z.number().int(),
  silenceAfterMinutes: z.number().int(),
  /** per-round close times as minutes after start, so the device never dispenses a closed round (BRD 4.2) */
  closeAfterMinutes: z.record(RoundKeySchema, z.number().int()),
});
export type DeviceConfig = z.infer<typeof DeviceConfigSchema>;

// ------------------------------------------------------------------ status

export const DeviceStatusBodySchema = z.object({
  fw: z.string().min(1).max(32),
  slot: z.number().int().min(0).max(28),
  trayHasPills: z.boolean(),
  rssi: z.number().int().min(-127).max(0),
  uptime: z.number().int().min(0),
  configVersion: z.number().int().min(0),
}).strict();
export type DeviceStatusBody = z.infer<typeof DeviceStatusBodySchema>;

export const DeviceStatusResponseSchema = z.object({ refetchConfig: z.boolean(), serverTime: z.number().int() });

// ------------------------------------------------------------------ events

const roundRef = { date: DateKeySchema, round: RoundKeySchema };
const base = {
  bootId: z.string().min(1).max(32),
  seq: z.number().int().min(0),
  at: InstantSchema,
};

export const DeviceEventSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('round_alert'), payload: z.object(roundRef) }),
  z.object({ ...base, type: z.literal('dispensed'), payload: z.object({ ...roundRef, slot: z.number().int().min(1).max(28), byButton: z.boolean() }) }),
  z.object({ ...base, type: z.literal('tray_picked'), payload: z.object(roundRef) }),
  z.object({ ...base, type: z.literal('tray_timeout'), payload: z.object(roundRef) }),
  z.object({ ...base, type: z.literal('snoozed'), payload: z.object({ ...roundRef, minutes: z.number().int().positive() }) }),
  z.object({ ...base, type: z.literal('skipped_to_bin'), payload: z.object({ slot: z.number().int().min(1).max(28) }) }),
  z.object({ ...base, type: z.literal('refill_slot_ready'), payload: z.object({ slot: z.number().int().min(0).max(28) }) }),
  z.object({ ...base, type: z.literal('pair_confirmed'), payload: z.object({ pairingId: UuidSchema }) }),
  z.object({ ...base, type: z.literal('homed'), payload: z.object({}) }),
  z.object({ ...base, type: z.literal('error'), payload: z.object({ code: z.string().max(40), message: z.string().max(200) }) }),
]);
export type DeviceEvent = z.infer<typeof DeviceEventSchema>;
export type DeviceEventType = DeviceEvent['type'];

export const DeviceEventsBodySchema = z.object({ events: z.array(DeviceEventSchema).min(1).max(DEVICE_EVENTS_MAX_BATCH) }).strict();
/** Duplicates (same bootId + seq) are accepted and counted, never processed twice. */
export const DeviceEventsResponseSchema = z.object({ accepted: z.number().int(), duplicates: z.number().int() });

// ------------------------------------------------------------------ commands

const cmdBase = { id: UuidSchema, expiresAt: InstantSchema };

export const DeviceCommandSchema = z.discriminatedUnion('type', [
  z.object({ ...cmdBase, type: z.literal('dispense'), payload: z.object(roundRef) }),
  z.object({ ...cmdBase, type: z.literal('pair_confirm'), payload: z.object({ pairingId: UuidSchema, seconds: z.number().int() }) }),
  z.object({ ...cmdBase, type: z.literal('refill_goto'), payload: z.object({ slot: z.number().int().min(1).max(28) }) }),
  z.object({ ...cmdBase, type: z.literal('refill_end'), payload: z.object({}) }),
  z.object({ ...cmdBase, type: z.literal('skip_slot'), payload: z.object({ slot: z.number().int().min(1).max(28) }) }),
  z.object({ ...cmdBase, type: z.literal('snooze_until'), payload: z.object({ ...roundRef, until: InstantSchema }) }),
  z.object({ ...cmdBase, type: z.literal('home'), payload: z.object({}) }),
  z.object({ ...cmdBase, type: z.literal('test_sound'), payload: z.object({}) }),
  z.object({ ...cmdBase, type: z.literal('reload_config'), payload: z.object({}) }),
]);
export type DeviceCommand = z.infer<typeof DeviceCommandSchema>;
export type DeviceCommandType = DeviceCommand['type'];

export const DeviceCommandsQuerySchema = z.object({ wait: z.coerce.number().int().min(0).max(LONG_POLL_MAX_SECONDS).default(LONG_POLL_MAX_SECONDS) });
export const DeviceCommandsResponseSchema = z.object({ commands: z.array(DeviceCommandSchema) });

export const DeviceCommandParamsSchema = z.object({ id: UuidSchema });
export const DeviceCommandAckBodySchema = z.discriminatedUnion('result', [
  z.object({ result: z.literal('ok') }).strict(),
  z.object({ result: z.literal('error'), reason: z.string().min(1).max(200) }).strict(),
]);
export type DeviceCommandAckBody = z.infer<typeof DeviceCommandAckBodySchema>;

export const DeviceIdParamSchema = z.object({ deviceId: DeviceIdSchema });
