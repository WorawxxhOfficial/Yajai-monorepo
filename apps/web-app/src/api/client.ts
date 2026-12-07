/**
 * The single way the app talks to data (BRD 7.1 D5, FR-DEMO-2). `HttpApiClient` calls the real API;
 * `DemoApiClient` (only in `VITE_DEMO=1` builds) answers from local demo data with the same shapes.
 */
import type {
  ActivityItem, AppDeviceCommand, CreateInviteBody, DeviceClaimBody, Pairing, RefillSession, RefillStep, SlotsResponse, CreatePatientBody, DateKey, ErrorCode, HistoryResponse, LoginBody, Me, Medication,
  MedicationBody, MedicationSaveResponse, MembersResponse, Patient, RegisterBody, RoundDetailResponse, RoundKey, RoundView,
  Settings, SettingsPatch, SkipReason, TodayResponse, LineStatus, LinkCodeResponse, PushSubscriptionBody, AuthConfig, PasswordResetBody,
  PasswordResetLink, UpdatePatientBody,
} from '@yajai/contract';

/** Every change carries a key made once per press, so a retry of that press is recorded once (FR-D2-4). */
type Key = string;

export interface ActivityPage { items: ActivityItem[]; nextCursor: string | null }
export interface InviteLink { url: string; expiresAt: string }

export interface ApiClient {
  me: () => Promise<Me>;
  register: (body: RegisterBody) => Promise<Me>;
  login: (body: LoginBody) => Promise<Me>;
  logout: () => Promise<void>;
  /** which sign-in buttons to show (FR-AUTH-2) */
  authConfig: () => Promise<AuthConfig>;
  /** sends a reset link over the user's LINE if linked; answers the same either way (FR-AUTH-4) */
  requestPasswordReset: (email: string) => Promise<void>;
  resetPassword: (body: PasswordResetBody) => Promise<void>;
  listPatients: () => Promise<Patient[]>;
  createPatient: (body: CreatePatientBody) => Promise<Patient>;
  updatePatient: (patientId: string, body: UpdatePatientBody, idempotencyKey: Key) => Promise<Patient>;
  /** FR-SET-5: the patient's name typed again */
  deletePatient: (patientId: string, confirmName: string, idempotencyKey: Key) => Promise<void>;
  today: (patientId: string) => Promise<TodayResponse>;
  round: (patientId: string, date: DateKey, round: RoundKey) => Promise<RoundDetailResponse>;
  /** "กินแล้ว (ลืมกด)" or a backfill; the key makes retries safe (FR-D2-4) */
  confirm: (patientId: string, date: DateKey, round: RoundKey, idempotencyKey: Key) => Promise<RoundView>;
  skip: (patientId: string, date: DateKey, round: RoundKey, reason: SkipReason, idempotencyKey: Key) => Promise<RoundView>;
  snooze: (patientId: string, date: DateKey, round: RoundKey, idempotencyKey: Key) => Promise<RoundView>;
  /** patient "รับยา": asks the device to dispense; the round closes when the device reports it (FR-P-2) */
  take: (patientId: string, date: DateKey, round: RoundKey, idempotencyKey: Key) => Promise<RoundView>;
  ackUrgent: (patientId: string, lastMissedRound: string, idempotencyKey: Key) => Promise<void>;
  medications: (patientId: string) => Promise<Medication[]>;
  addMedication: (patientId: string, body: MedicationBody, idempotencyKey: Key) => Promise<MedicationSaveResponse>;
  updateMedication: (id: string, body: MedicationBody, idempotencyKey: Key) => Promise<MedicationSaveResponse>;
  deleteMedication: (id: string, idempotencyKey: Key) => Promise<void>;
  settings: (patientId: string) => Promise<Settings>;
  patchSettings: (patientId: string, patch: SettingsPatch, idempotencyKey: Key) => Promise<Settings>;
  history: (patientId: string, from: DateKey, to: DateKey) => Promise<HistoryResponse>;
  /** the doctor's CSV (FR-HIS-4) */
  historyCsv: (patientId: string, from: DateKey, to: DateKey) => Promise<Blob>;
  activity: (patientId: string, cursor: string | null) => Promise<ActivityPage>;
  members: (patientId: string) => Promise<MembersResponse>;
  createInvite: (patientId: string, body: CreateInviteBody) => Promise<InviteLink>;
  acceptInvite: (token: string, idempotencyKey: Key) => Promise<{ patientId: string }>;
  removeMember: (patientId: string, userId: string, idempotencyKey: Key) => Promise<void>;
  /** a reset link for a teammate who forgot their password (FR-AUTH-4) */
  memberResetLink: (patientId: string, userId: string) => Promise<PasswordResetLink>;
  /** claim code check; the device then waits 60 s for its button (FR-PAIR-1, FR-PAIR-2) */
  claimDevice: (body: DeviceClaimBody) => Promise<Pairing>;
  pairing: (pairingId: string) => Promise<Pairing>;
  unpairDevice: (patientId: string, idempotencyKey: Key) => Promise<void>;
  deviceCommand: (patientId: string, type: AppDeviceCommand, idempotencyKey: Key) => Promise<void>;
  /** the 7 × 4 tray (FR-MED-2) */
  slots: (patientId: string) => Promise<SlotsResponse>;
  /** the refill session in progress, or null (FR-REF-1) */
  refill: (patientId: string) => Promise<RefillSession | null>;
  refillStep: (patientId: string, step: RefillStep, idempotencyKey: Key) => Promise<RefillSession | null>;
  /** what is linked to LINE, for settings (FR-LINE-7) */
  lineStatus: (patientId: string) => Promise<LineStatus>;
  /** a one-time code (FR-LINE-1): null target links the caller's own LINE; `patient`/`group` link for a patient */
  lineLinkCode: (target: LineCodeTarget | null) => Promise<LinkCodeResponse>;
  unlinkLineGroup: (patientId: string, idempotencyKey: Key) => Promise<void>;
  /** the server's push key, or null when push is not set up there (FR-PUSH) */
  vapidKey: () => Promise<string | null>;
  savePushSubscription: (body: PushSubscriptionBody, idempotencyKey: Key) => Promise<void>;
  deletePushSubscription: (endpoint: string, idempotencyKey: Key) => Promise<void>;
}

export interface LineCodeTarget { patientId: string; purpose: 'patient' | 'group' }

/** An error answer from the API (or a network failure, code INTERNAL with status 0). */
export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, status: number, details: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}
