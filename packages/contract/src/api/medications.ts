/** Medications, the 7 × 4 tray and refill mode (FR-MED, FR-REF, BRD 4.8, 9.2). */
import { z } from 'zod';
import {
  DateKeySchema, FoodTimingSchema, InstantSchema, PER_DOSE_MAX, PER_DOSE_MIN, RoundKeySchema, UuidSchema,
} from '../primitives';

export const MedicationSchema = z.object({
  id: UuidSchema,
  patientId: UuidSchema,
  name: z.string(),
  dose: z.string().nullable(),
  perDose: z.number().int().min(PER_DOSE_MIN).max(PER_DOSE_MAX),
  rounds: z.array(RoundKeySchema).min(1),
  food: FoodTimingSchema,
  note: z.string().nullable(),
  updatedAt: InstantSchema,
});
export type Medication = z.infer<typeof MedicationSchema>;

const roundsField = z.array(RoundKeySchema).min(1).max(4).refine((r) => new Set(r).size === r.length, 'rounds must be unique');

export const MedicationBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
  dose: z.string().trim().max(40).nullable().optional(),
  perDose: z.number().int().min(PER_DOSE_MIN).max(PER_DOSE_MAX),
  rounds: roundsField,
  food: FoodTimingSchema,
  note: z.string().trim().max(200).nullable().optional(),
});
export type MedicationBody = z.infer<typeof MedicationBodySchema>;

export const MedicationPatchSchema = MedicationBodySchema.partial();
export const MedicationParamsSchema = z.object({ id: UuidSchema });
export const MedicationListSchema = z.object({ items: z.array(MedicationSchema) });

/** Result of saving a medication: the slot check of FR-MED-3. */
export const MedicationSaveResponseSchema = z.object({
  medication: MedicationSchema,
  /** rounds whose slot holds more than 6 pills (warning only) */
  crowdedRounds: z.array(RoundKeySchema),
});
export type MedicationSaveResponse = z.infer<typeof MedicationSaveResponseSchema>;

/** `details` of SLOT_OVERFILLED: the rounds whose slot would hold more than 8 pills. */
export const SlotOverfilledDetailsSchema = z.object({ rounds: z.array(RoundKeySchema) });

export const SlotStateSchema = z.enum(['filled', 'dispensed', 'next', 'empty']);
export type SlotStateName = z.infer<typeof SlotStateSchema>;

export const SlotsResponseSchema = z.object({
  /** null before the first refill */
  cycle: z.object({ id: UuidSchema, startDate: DateKeySchema, completedAt: InstantSchema }).nullable(),
  /** 28 entries, slot 1 first */
  slots: z.array(z.object({
    slot: z.number().int().min(1).max(28),
    date: DateKeySchema.nullable(),
    round: RoundKeySchema,
    state: SlotStateSchema,
    pills: z.number().int().min(0),
  })).length(28),
  /** meds were edited after this cycle was filled: the device still holds the old set (BRD 4.8) */
  scheduleChangedSinceRefill: z.boolean(),
});
export type SlotsResponse = z.infer<typeof SlotsResponseSchema>;

/** Refill wizard state (FR-REF-1, FR-REF-2). */
export const RefillSessionSchema = z.object({
  /** slots to visit, in order */
  plan: z.array(z.number().int().min(1).max(28)),
  /** index into plan of the slot being filled */
  index: z.number().int().min(0),
  slot: z.number().int().min(1).max(28),
  /** the day and round this slot will be dispensed */
  date: DateKeySchema,
  round: RoundKeySchema,
  meds: z.array(z.object({ name: z.string(), perDose: z.number().int() })),
  /** the device reported it reached the slot; the "next" button waits for this */
  deviceReady: z.boolean(),
  deviceOnline: z.boolean(),
});
export type RefillSession = z.infer<typeof RefillSessionSchema>;

export const RefillResponseSchema = z.object({ session: RefillSessionSchema.nullable() });
