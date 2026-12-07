/**
 * The single way the app talks to data (BRD 7.1 D5, FR-DEMO-2). `HttpApiClient` calls the real API;
 * `DemoApiClient` (only in `VITE_DEMO=1` builds) answers from local demo data with the same shapes.
 */
import type {
  CreatePatientBody, DateKey, ErrorCode, LoginBody, Me, Patient, RegisterBody, RoundDetailResponse, RoundKey,
  RoundView, TodayResponse,
} from '@yajai/contract';

export interface ApiClient {
  me: () => Promise<Me>;
  register: (body: RegisterBody) => Promise<Me>;
  login: (body: LoginBody) => Promise<Me>;
  logout: () => Promise<void>;
  listPatients: () => Promise<Patient[]>;
  createPatient: (body: CreatePatientBody) => Promise<Patient>;
  today: (patientId: string) => Promise<TodayResponse>;
  round: (patientId: string, date: DateKey, round: RoundKey) => Promise<RoundDetailResponse>;
  /** "กินแล้ว (ลืมกด)" or a backfill; the key makes retries safe (FR-D2-4) */
  confirm: (patientId: string, date: DateKey, round: RoundKey, idempotencyKey: string) => Promise<RoundView>;
}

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
