/** Pairing and device commands from the app side (FR-PAIR, FR-SET-4, BRD 9.2). */
import { z } from 'zod';
import { ClaimCodeSchema, DeviceIdSchema, InstantSchema, UuidSchema } from '../primitives';

export const PAIRING_SECONDS = 60;
/** Wrong claim codes per device before a 1-hour lock (FR-PAIR-1). */
export const CLAIM_MAX_FAILURES = 5;
export const CLAIM_LOCK_MINUTES = 60;

export const DeviceClaimBodySchema = z.object({
  deviceId: DeviceIdSchema,
  claimCode: z.string().trim().toUpperCase().pipe(ClaimCodeSchema),
  patientId: UuidSchema,
}).strict();
export type DeviceClaimBody = z.infer<typeof DeviceClaimBodySchema>;

export const PairingSchema = z.object({
  id: UuidSchema,
  deviceId: DeviceIdSchema,
  expiresAt: InstantSchema,
  status: z.enum(['waiting', 'confirmed', 'expired']),
});
export type Pairing = z.infer<typeof PairingSchema>;

export const PairingParamsSchema = z.object({ id: UuidSchema });

export const AppDeviceCommandBodySchema = z.object({ type: z.enum(['test', 'home']) }).strict();
export type AppDeviceCommand = z.infer<typeof AppDeviceCommandBodySchema>['type'];

/** Buttons of the refill wizard (FR-REF-1): POST /patients/:id/refill/:step. */
export const REFILL_STEPS = ['start', 'next', 'back', 'cancel', 'finish'] as const;
export const RefillStepSchema = z.enum(REFILL_STEPS);
export type RefillStep = z.infer<typeof RefillStepSchema>;
