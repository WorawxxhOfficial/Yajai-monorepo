import { describe, expect, it } from 'vitest';
import {
  ACTIONS, ApiErrorBodySchema, ClaimCodeSchema, CreatePatientBodySchema, DateKeySchema, DeviceAuthSchema,
  DeviceClaimBodySchema, DeviceEventsBodySchema, ERROR_CODES, ERROR_INFO, HistoryQuerySchema, InstantSchema,
  MedicationBodySchema, MEMBER_ROLES, PERMISSIONS, RegisterBodySchema, ScheduleSchema, SettingsPatchSchema, isDateKey,
  ActivityPageSchema, PageQuerySchema, roundId,
} from './index';

describe('primitives', () => {
  it('accepts only real dates', () => {
    expect(isDateKey('2026-12-06')).toBe(true);
    expect(isDateKey('2028-02-29')).toBe(true);
    expect(isDateKey('2026-02-29')).toBe(false);
    expect(isDateKey('2026-13-01')).toBe(false);
    expect(isDateKey('26-12-06')).toBe(false);
    expect(DateKeySchema.safeParse('2026-02-30').success).toBe(false);
  });

  it('accepts HH:MM schedules only', () => {
    expect(ScheduleSchema.safeParse({ morning: '08:00', noon: '12:00', evening: '18:00', bedtime: '21:00' }).success).toBe(true);
    expect(ScheduleSchema.safeParse({ morning: '8:00', noon: '12:00', evening: '18:00', bedtime: '21:00' }).success).toBe(false);
    expect(ScheduleSchema.safeParse({ morning: '24:00', noon: '12:00', evening: '18:00', bedtime: '21:00' }).success).toBe(false);
  });

  it('requires an offset on instants', () => {
    expect(InstantSchema.safeParse('2026-12-06T05:00:00.000Z').success).toBe(true);
    expect(InstantSchema.safeParse('2026-12-06T12:00:00+07:00').success).toBe(true);
    expect(InstantSchema.safeParse('2026-12-06 12:00').success).toBe(false);
  });

  it('uses the claim code alphabet without O, I, 0 and 1', () => {
    expect(ClaimCodeSchema.safeParse('ABC234').success).toBe(true);
    expect(ClaimCodeSchema.safeParse('ABCO23').success).toBe(false);
    expect(ClaimCodeSchema.safeParse('ABC1Z2').success).toBe(false);
    expect(DeviceClaimBodySchema.parse({ deviceId: 'YJ-0412', claimCode: ' abc234 ', patientId: '0b8a5a52-31d4-4c4a-9e29-3f0d2c1f5a11' }).claimCode).toBe('ABC234');
  });
});

describe('ids and pages', () => {
  it('builds round ids and pages with cursor', () => {
    expect(roundId('2026-12-06', 'noon')).toBe('2026-12-06_noon');
    expect(PageQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(PageQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    expect(ActivityPageSchema.safeParse({ items: [], nextCursor: null }).success).toBe(true);
  });
});

describe('errors', () => {
  it('has a status and Thai message for every code', () => {
    for (const code of ERROR_CODES) {
      expect(ERROR_INFO[code].status).toBeGreaterThanOrEqual(400);
      expect(ERROR_INFO[code].message).toMatch(/[฀-๿]/);
    }
  });
  it('validates the error body shape', () => {
    expect(ApiErrorBodySchema.safeParse({ error: { code: 'ROUND_ALREADY_CLOSED', message: 'x', details: {} } }).success).toBe(true);
    expect(ApiErrorBodySchema.safeParse({ error: { code: 'NOPE', message: 'x', details: {} } }).success).toBe(false);
  });
});

describe('permissions matrix', () => {
  it('has a grant for every action and role', () => {
    for (const a of ACTIONS) for (const r of MEMBER_ROLES) expect(['yes', 'no', 'if_claimer']).toContain(PERMISSIONS[a][r]);
  });
});

describe('API bodies', () => {
  it('normalises emails and enforces the password length (FR-AUTH-1)', () => {
    const ok = RegisterBodySchema.parse({ email: ' Nong.A@Example.com ', password: '12345678', displayName: 'น้องเอ' });
    expect(ok.email).toBe('nong.a@example.com');
    expect(RegisterBodySchema.safeParse({ email: 'a@b.co', password: '1234567', displayName: 'x' }).success).toBe(false);
  });

  it('requires consent to create a patient (FR-ONB-2)', () => {
    expect(CreatePatientBodySchema.safeParse({ displayName: 'คุณยายมาลี', consent: true }).success).toBe(true);
    expect(CreatePatientBodySchema.safeParse({ displayName: 'คุณยายมาลี', consent: false }).success).toBe(false);
    expect(CreatePatientBodySchema.safeParse({ displayName: '', consent: true }).success).toBe(false);
  });

  it('validates medications (FR-MED-1)', () => {
    const base = { name: 'ยาลดความดัน', perDose: 1, rounds: ['morning'], food: 'after' };
    expect(MedicationBodySchema.safeParse(base).success).toBe(true);
    expect(MedicationBodySchema.safeParse({ ...base, perDose: 5 }).success).toBe(false);
    expect(MedicationBodySchema.safeParse({ ...base, rounds: [] }).success).toBe(false);
    expect(MedicationBodySchema.safeParse({ ...base, rounds: ['noon', 'noon'] }).success).toBe(false);
  });

  it('limits history ranges and settings patches', () => {
    expect(HistoryQuerySchema.safeParse({ from: '2026-11-07', to: '2026-12-06' }).success).toBe(true);
    expect(HistoryQuerySchema.safeParse({ from: '2026-12-07', to: '2026-12-06' }).success).toBe(false);
    expect(HistoryQuerySchema.safeParse({ from: '2026-10-01', to: '2026-12-06' }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ escalation: { group: 45 } }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ escalation: { group: 40 } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ escalation: { caregiver: 5 } }).success).toBe(false);
  });
});

describe('device protocol (BRD 10)', () => {
  const ev = { bootId: 'b1', seq: 1, at: '2026-12-06T05:00:00.000Z' };
  it('parses events by type and caps batches at 50', () => {
    const body = { events: [{ ...ev, type: 'dispensed', payload: { date: '2026-12-06', round: 'noon', slot: 18, byButton: true } }] };
    expect(DeviceEventsBodySchema.safeParse(body).success).toBe(true);
    const wrong = { events: [{ ...ev, type: 'dispensed', payload: { slot: 18 } }] };
    expect(DeviceEventsBodySchema.safeParse(wrong).success).toBe(false);
    const many = { events: Array.from({ length: 51 }, (_, i) => ({ ...ev, seq: i, type: 'homed', payload: {} })) };
    expect(DeviceEventsBodySchema.safeParse(many).success).toBe(false);
  });
  it('checks the device auth header format', () => {
    expect(DeviceAuthSchema.safeParse(`Device YJ-0412:${'a'.repeat(43)}`).success).toBe(true);
    expect(DeviceAuthSchema.safeParse('Device YJ-0412:short').success).toBe(false);
  });
});
