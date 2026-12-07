/**
 * Database tables (BRD section 8). Names are snake_case plural, ids are uuid, every table has
 * `created_at`, editable tables have `updated_at`. Migrations are generated from this file with
 * `pnpm --filter @yajai/api db:generate` and never edited by hand.
 */
import { sql } from 'drizzle-orm';
import {
  boolean, check, date, index, integer, jsonb, pgEnum, pgTable, primaryKey, smallint, text, time, timestamp,
  uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';
import { ROUND_KEYS, ROUND_OUTCOMES } from '@yajai/contract';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();
const instant = (name: string) => timestamp(name, { withTimezone: true });

export const roundKey = pgEnum('round_key', ROUND_KEYS);
export const roundOutcome = pgEnum('round_outcome', ROUND_OUTCOMES);
export const memberRole = pgEnum('member_role', ['patient', 'caregiver']);
export const actionChannel = pgEnum('action_channel', ['device', 'app', 'line_private', 'line_group', 'system']);
export const skipReason = pgEnum('skip_reason', ['doctor', 'hospital', 'away']);
export const foodTiming = pgEnum('food_timing', ['before', 'after', 'none']);
export const actorType = pgEnum('actor_type', ['user', 'line', 'system', 'device', 'operator']);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** stored lower-case (the contract normalises it); unique index gives citext-like behaviour */
  email: text('email'),
  passwordHash: text('password_hash'),
  googleSub: text('google_sub'),
  displayName: text('display_name').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex('users_email_unique').on(t.email),
  uniqueIndex('users_google_sub_unique').on(t.googleSub),
  check('users_email_lower', sql`${t.email} = lower(${t.email})`),
]);

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** sha256 of the cookie token; the token itself is never stored */
  tokenHash: text('token_hash').notNull(),
  expiresAt: instant('expires_at').notNull(),
  lastSeenAt: instant('last_seen_at').notNull().defaultNow(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('sessions_token_hash_unique').on(t.tokenHash), index('sessions_user_idx').on(t.userId)]);

/** Failed logins per email, for the 5-in-15-minutes lockout (FR-AUTH-1). */
export const loginFailures = pgTable('login_failures', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull(),
  at: instant('at').notNull(),
  createdAt: createdAt(),
}, (t) => [index('login_failures_email_at_idx').on(t.email, t.at)]);

export const patients = pgTable('patients', {
  id: uuid('id').primaryKey().defaultRandom(),
  displayName: text('display_name').notNull(),
  initial: text('initial').notNull(),
  age: smallint('age'),
  phone: text('phone'),
  /** AES-256-GCM, key from DATA_ENCRYPTION_KEY (NFR-8) */
  healthNoteEnc: text('health_note_enc'),
  scheduleMorning: time('schedule_morning').notNull(),
  scheduleNoon: time('schedule_noon').notNull(),
  scheduleEvening: time('schedule_evening').notNull(),
  scheduleBedtime: time('schedule_bedtime').notNull(),
  consentAt: instant('consent_at').notNull(),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  check('patients_schedule_order', sql`${t.scheduleNoon} - ${t.scheduleMorning} >= interval '60 minutes'
    and ${t.scheduleEvening} - ${t.scheduleNoon} >= interval '60 minutes'
    and ${t.scheduleBedtime} - ${t.scheduleEvening} >= interval '60 minutes'`),
]);

export const patientMembers = pgTable('patient_members', {
  patientId: uuid('patient_id').notNull().references(() => patients.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: memberRole('role').notNull(),
  /** "ฉันกินยาเอง": a caregiver who is also this patient (FR-ONB-1, FR-P-4) */
  isSelf: boolean('is_self').notNull().default(false),
  relation: text('relation'),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.patientId, t.userId] }), index('patient_members_user_idx').on(t.userId)]);

export const medications = pgTable('medications', {
  id: uuid('id').primaryKey().defaultRandom(),
  patientId: uuid('patient_id').notNull().references(() => patients.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  dose: text('dose'),
  perDose: smallint('per_dose').notNull(),
  rounds: roundKey('rounds').array().notNull(),
  food: foodTiming('food').notNull(),
  note: text('note'),
  archivedAt: instant('archived_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index('medications_patient_idx').on(t.patientId),
  check('medications_per_dose', sql`${t.perDose} between 1 and 4`),
  check('medications_rounds_not_empty', sql`cardinality(${t.rounds}) > 0`),
]);

export const roundRecords = pgTable('round_records', {
  patientId: uuid('patient_id').notNull().references(() => patients.id, { onDelete: 'cascade' }),
  date: date('date', { mode: 'string' }).notNull(),
  round: roundKey('round').notNull(),
  outcome: roundOutcome('outcome'),
  outcomeAt: instant('outcome_at'),
  byUserId: uuid('by_user_id').references(() => users.id, { onDelete: 'set null' }),
  byLineUserId: text('by_line_user_id'),
  via: actionChannel('via'),
  skipReason: skipReason('skip_reason'),
  /** [{ role, minutes, at, byUserId?, byLineUserId? }] */
  snoozes: jsonb('snoozes').$type<StoredSnooze[]>().notNull().default([]),
  claimedByLineUserId: text('claimed_by_line_user_id'),
  claimedAt: instant('claimed_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  primaryKey({ columns: [t.patientId, t.date, t.round] }),
  index('round_records_patient_outcome_at_idx').on(t.patientId, t.outcomeAt),
  check('round_records_skip_reason', sql`(${t.outcome} = 'skipped') = (${t.skipReason} is not null)`),
  check('round_records_outcome_at', sql`(${t.outcome} is null) = (${t.outcomeAt} is null)`),
]);

export interface StoredSnooze {
  role: 'patient' | 'caregiver';
  minutes: number;
  /** ISO instant */
  at: string;
  byUserId: string | null;
  byLineUserId: string | null;
}

export const escalationSettings = pgTable('escalation_settings', {
  patientId: uuid('patient_id').primaryKey().references(() => patients.id, { onDelete: 'cascade' }),
  repeatPatient: smallint('repeat_patient').notNull(),
  caregiver: smallint('caregiver').notNull(),
  groupDelay: smallint('group_delay').notNull(),
  finalCaregiver: smallint('final_caregiver').notNull(),
  closeAfter: smallint('close_after').notNull(),
  nightStart: time('night_start').notNull(),
  nightEnd: time('night_end').notNull(),
  hideDrugNames: boolean('hide_drug_names').notNull(),
  notifyGroupOnTaken: boolean('notify_group_on_taken').notNull(),
  lowStockRounds: smallint('low_stock_rounds').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [check('escalation_group_delay', sql`${t.groupDelay} in (20, 30, 45)`)]);

/** Append-only; `details` never holds health notes (BRD 8). */
export const auditLog = pgTable('audit_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  actorType: actorType('actor_type').notNull(),
  actorId: text('actor_id'),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(),
  targetId: text('target_id').notNull(),
  details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
  at: instant('at').notNull(),
  createdAt: createdAt(),
}, (t) => [index('audit_log_target_idx').on(t.targetType, t.targetId, t.at)]);

/** Stored responses of state-changing requests, kept 24 hours (BRD 9.1). */
export const idempotencyKeys = pgTable('idempotency_keys', {
  key: uuid('key').notNull(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  route: text('route').notNull(),
  requestHash: text('request_hash').notNull(),
  statusCode: integer('status_code'),
  response: jsonb('response'),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.key] }), index('idempotency_keys_created_idx').on(t.createdAt)]);

/** Urgent alerts (BRD 4.6). The worker raises them (phase 4); an ack is remembered by the streak's newest missed round. */
export const urgentAlerts = pgTable('urgent_alerts', {
  id: uuid('id').primaryKey().defaultRandom(),
  patientId: uuid('patient_id').notNull().references(() => patients.id, { onDelete: 'cascade' }),
  /** "YYYY-MM-DD_round" of the newest missed round */
  lastMissedRound: text('last_missed_round').notNull(),
  raisedAt: instant('raised_at').notNull(),
  renotifyCount: smallint('renotify_count').notNull().default(0),
  ackedBy: uuid('acked_by').references(() => users.id, { onDelete: 'set null' }),
  ackedAt: instant('acked_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('urgent_alerts_patient_round_unique').on(t.patientId, t.lastMissedRound)]);

/**
 * Every saved schedule of a patient (FR-SET-2). A change applies from the next round that has not started,
 * so past rounds need the times they had; `patients.schedule_*` mirrors the newest version.
 */
export const patientSchedules = pgTable('patient_schedules', {
  id: uuid('id').primaryKey().defaultRandom(),
  patientId: uuid('patient_id').notNull().references(() => patients.id, { onDelete: 'cascade' }),
  effectiveAt: instant('effective_at').notNull(),
  morning: time('morning').notNull(),
  noon: time('noon').notNull(),
  evening: time('evening').notNull(),
  bedtime: time('bedtime').notNull(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
}, (t) => [index('patient_schedules_patient_idx').on(t.patientId, t.effectiveAt)]);

/** One-time invite links for new caregivers, valid 7 days (FR-SET-1). Only the token's hash is stored. */
export const invites = pgTable('invites', {
  id: uuid('id').primaryKey().defaultRandom(),
  patientId: uuid('patient_id').notNull().references(() => patients.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  role: memberRole('role').notNull(),
  relation: text('relation'),
  expiresAt: instant('expires_at').notNull(),
  usedAt: instant('used_at'),
  usedBy: uuid('used_by').references(() => users.id, { onDelete: 'set null' }),
  createdBy: uuid('created_by').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('invites_token_hash_unique').on(t.tokenHash), index('invites_patient_idx').on(t.patientId)]);

/**
 * Pill dispensers (BRD 5.8, 10). `id` is the printed device id (YJ-xxxx). Only hashes of the claim code and
 * the device secret are stored. `config_version` goes up whenever the config the device should run changes.
 */
export const devices = pgTable('devices', {
  id: text('id').primaryKey(),
  claimCodeHash: text('claim_code_hash').notNull(),
  secretHash: text('secret_hash').notNull(),
  patientId: uuid('patient_id').references(() => patients.id, { onDelete: 'set null' }),
  fw: text('fw'),
  lastSeenAt: instant('last_seen_at'),
  slot: smallint('slot'),
  trayHasPills: boolean('tray_has_pills').notNull().default(false),
  rssi: smallint('rssi'),
  configVersion: integer('config_version').notNull().default(1),
  claimFailures: smallint('claim_failures').notNull().default(0),
  claimWindowStart: instant('claim_window_start'),
  claimLockedUntil: instant('claim_locked_until'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex('devices_patient_unique').on(t.patientId),
  check('devices_id_format', sql`${t.id} ~ '^YJ-[0-9A-Z]{4}$'`),
  check('devices_slot_range', sql`${t.slot} between 0 and 28`),
]);

/** "Press the button on the device within 60 seconds" (FR-PAIR-2, FR-PAIR-3). */
export const pairingRequests = pgTable('pairing_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  deviceId: text('device_id').notNull().references(() => devices.id, { onDelete: 'cascade' }),
  patientId: uuid('patient_id').notNull().references(() => patients.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: instant('expires_at').notNull(),
  confirmedAt: instant('confirmed_at'),
  createdAt: createdAt(),
}, (t) => [index('pairing_requests_device_idx').on(t.deviceId)]);

export const deviceCommandType = pgEnum('device_command_type', [
  'dispense', 'pair_confirm', 'refill_goto', 'refill_end', 'skip_slot', 'snooze_until', 'home', 'test_sound', 'reload_config',
]);

/** Commands waiting for the device's long-poll (BRD 10). Expired commands are never sent. */
export const deviceCommands = pgTable('device_commands', {
  id: uuid('id').primaryKey().defaultRandom(),
  deviceId: text('device_id').notNull().references(() => devices.id, { onDelete: 'cascade' }),
  type: deviceCommandType('type').notNull(),
  payload: jsonb('payload').notNull(),
  expiresAt: instant('expires_at').notNull(),
  deliveredAt: instant('delivered_at'),
  ackedAt: instant('acked_at'),
  result: text('result'),
  error: text('error'),
  createdAt: createdAt(),
}, (t) => [index('device_commands_pending_idx').on(t.deviceId, t.ackedAt, t.expiresAt)]);

/** Everything the device reported, once: (device, boot, seq) is unique so a resent batch is not processed twice. */
export const deviceEvents = pgTable('device_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  deviceId: text('device_id').notNull().references(() => devices.id, { onDelete: 'cascade' }),
  bootId: text('boot_id').notNull(),
  seq: integer('seq').notNull(),
  type: text('type').notNull(),
  payload: jsonb('payload').notNull(),
  occurredAt: instant('occurred_at').notNull(),
  receivedAt: instant('received_at').notNull(),
}, (t) => [
  uniqueIndex('device_events_dedupe').on(t.deviceId, t.bootId, t.seq),
  index('device_events_received_idx').on(t.receivedAt),
]);

/**
 * Refill cycles (BRD 4.8). A row is first the refill session in progress (`completed_at` and `cancelled_at`
 * null), then the cycle once completed. The current cycle is the latest completed one. `slot_pills` is what
 * was put in each slot, so later medication edits do not change what the device holds.
 */
export const refillCycles = pgTable('refill_cycles', {
  id: uuid('id').primaryKey().defaultRandom(),
  patientId: uuid('patient_id').notNull().references(() => patients.id, { onDelete: 'cascade' }),
  startDate: date('start_date', { mode: 'string' }).notNull(),
  plan: smallint('plan').array().notNull(),
  slotPills: smallint('slot_pills').array().notNull(),
  /** index into `plan` of the slot being filled */
  step: smallint('step').notNull().default(0),
  /** the device reported it reached plan[step] */
  readySlot: smallint('ready_slot'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  completedAt: instant('completed_at'),
  cancelledAt: instant('cancelled_at'),
}, (t) => [
  index('refill_cycles_patient_idx').on(t.patientId, t.completedAt),
  uniqueIndex('refill_cycles_one_open').on(t.patientId).where(sql`${t.completedAt} is null and ${t.cancelledAt} is null`),
]);
