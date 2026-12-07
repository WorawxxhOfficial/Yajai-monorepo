/** `ApiClient` over HTTP: same origin (BRD 7.1 D6), cookie session, every answer parsed with the contract. */
import {
  AcceptInviteResponseSchema, ActivityPageSchema, API_PREFIX, ApiErrorBodySchema, HistoryResponseSchema, IDEMPOTENCY_HEADER,
  InviteSchema, MedicationListSchema, PairingSchema, RefillResponseSchema, SlotsResponseSchema, MedicationSaveResponseSchema, MembersResponseSchema, MeSchema, OkSchema,
  PatientListSchema, PatientSchema, RoundActionResponseSchema, RoundDetailResponseSchema, SettingsSchema, TodayResponseSchema,
  LineStatusSchema, LinkCodeResponseSchema, VapidKeyResponseSchema, AuthConfigSchema, PasswordResetLinkSchema, type DateKey, type RoundKey,
} from '@yajai/contract';
import type { z } from 'zod';
import { m } from '../messages';
import { ApiError, type ApiClient } from './client';

type Fetch = typeof fetch;

interface Request<S extends z.ZodType> {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  schema: S;
  body?: unknown;
  headers?: Record<string, string>;
}

const enc = encodeURIComponent;
const idem = (key: string) => ({ [IDEMPOTENCY_HEADER]: key });
const roundPath = (id: string, date: DateKey, round: RoundKey) => `/patients/${enc(id)}/rounds/${date}/${round}`;
const range = (from: DateKey, to: DateKey) => `from=${from}&to=${to}`;

export class HttpApiClient implements ApiClient {
  constructor(private readonly base = API_PREFIX, private readonly fetchFn: Fetch = (...a) => fetch(...a)) {}

  /** The raw answer; an error answer becomes an `ApiError`. */
  private async raw(r: Omit<Request<z.ZodType>, 'schema'>, accept = 'application/json'): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.base}${r.path}`, {
        method: r.method,
        credentials: 'same-origin',
        headers: { accept, ...(r.body === undefined ? {} : { 'content-type': 'application/json' }), ...r.headers },
        body: r.body === undefined ? undefined : JSON.stringify(r.body),
      });
    } catch (err) {
      throw new ApiError('INTERNAL', m.common.network, 0, { cause: String(err) });
    }
    if (res.ok) return res;
    // a body that is not JSON (e.g. a proxy error page) is an unexpected answer
    const parsed = ApiErrorBodySchema.safeParse(await res.json().catch(() => null));
    if (parsed.success) throw new ApiError(parsed.data.error.code, parsed.data.error.message, res.status, parsed.data.error.details);
    throw new ApiError('INTERNAL', m.common.unexpected, res.status);
  }

  private async send<S extends z.ZodType>(r: Request<S>): Promise<z.infer<S>> {
    const res = await this.raw(r);
    const json: unknown = await res.json().catch(() => null);
    const parsed = r.schema.safeParse(json);
    if (!parsed.success) throw new ApiError('INTERNAL', m.common.unexpected, res.status, { issues: parsed.error.issues });
    return parsed.data;
  }

  me = () => this.send({ method: 'GET', path: '/auth/me', schema: MeSchema });
  register: ApiClient['register'] = (body) => this.send({ method: 'POST', path: '/auth/register', schema: MeSchema, body });
  login: ApiClient['login'] = (body) => this.send({ method: 'POST', path: '/auth/login', schema: MeSchema, body });
  logout = async () => { await this.send({ method: 'POST', path: '/auth/logout', schema: OkSchema }); };
  authConfig = () => this.send({ method: 'GET', path: '/auth/config', schema: AuthConfigSchema });
  requestPasswordReset: ApiClient['requestPasswordReset'] = async (email) => {
    await this.send({ method: 'POST', path: '/auth/password-reset/request', schema: OkSchema, body: { email } });
  };
  resetPassword: ApiClient['resetPassword'] = async (body) => {
    await this.send({ method: 'POST', path: '/auth/password-reset', schema: OkSchema, body });
  };
  listPatients = async () => (await this.send({ method: 'GET', path: '/patients', schema: PatientListSchema })).items;
  createPatient: ApiClient['createPatient'] = (body) => this.send({ method: 'POST', path: '/patients', schema: PatientSchema, body });
  updatePatient: ApiClient['updatePatient'] = (id, body, key) =>
    this.send({ method: 'PATCH', path: `/patients/${enc(id)}`, schema: PatientSchema, body, headers: idem(key) });
  deletePatient: ApiClient['deletePatient'] = async (id, confirmName, key) => {
    await this.send({ method: 'DELETE', path: `/patients/${enc(id)}`, schema: OkSchema, body: { confirmName }, headers: idem(key) });
  };
  today: ApiClient['today'] = (id) => this.send({ method: 'GET', path: `/patients/${enc(id)}/today`, schema: TodayResponseSchema });
  round: ApiClient['round'] = (id, date, round) =>
    this.send({ method: 'GET', path: roundPath(id, date, round), schema: RoundDetailResponseSchema });
  confirm: ApiClient['confirm'] = async (id, date, round, key) => (await this.send({
    method: 'POST', path: `${roundPath(id, date, round)}/confirm`, schema: RoundActionResponseSchema, body: {}, headers: idem(key),
  })).round;
  skip: ApiClient['skip'] = async (id, date, round, reason, key) => (await this.send({
    method: 'POST', path: `${roundPath(id, date, round)}/skip`, schema: RoundActionResponseSchema, body: { reason }, headers: idem(key),
  })).round;
  snooze: ApiClient['snooze'] = async (id, date, round, key) => (await this.send({
    method: 'POST', path: `${roundPath(id, date, round)}/snooze`, schema: RoundActionResponseSchema, body: {}, headers: idem(key),
  })).round;
  take: ApiClient['take'] = async (id, date, round, key) => (await this.send({
    method: 'POST', path: `${roundPath(id, date, round)}/take`, schema: RoundActionResponseSchema, body: {}, headers: idem(key),
  })).round;
  ackUrgent: ApiClient['ackUrgent'] = async (id, lastMissedRound, key) => {
    await this.send({ method: 'POST', path: `/patients/${enc(id)}/urgent/ack`, schema: OkSchema, body: { lastMissedRound }, headers: idem(key) });
  };
  medications: ApiClient['medications'] = async (id) =>
    (await this.send({ method: 'GET', path: `/patients/${enc(id)}/medications`, schema: MedicationListSchema })).items;
  addMedication: ApiClient['addMedication'] = (id, body, key) =>
    this.send({ method: 'POST', path: `/patients/${enc(id)}/medications`, schema: MedicationSaveResponseSchema, body, headers: idem(key) });
  updateMedication: ApiClient['updateMedication'] = (id, body, key) =>
    this.send({ method: 'PATCH', path: `/medications/${enc(id)}`, schema: MedicationSaveResponseSchema, body, headers: idem(key) });
  deleteMedication: ApiClient['deleteMedication'] = async (id, key) => {
    await this.send({ method: 'DELETE', path: `/medications/${enc(id)}`, schema: OkSchema, headers: idem(key) });
  };
  settings: ApiClient['settings'] = (id) => this.send({ method: 'GET', path: `/patients/${enc(id)}/settings`, schema: SettingsSchema });
  patchSettings: ApiClient['patchSettings'] = (id, body, key) =>
    this.send({ method: 'PATCH', path: `/patients/${enc(id)}/settings`, schema: SettingsSchema, body, headers: idem(key) });
  history: ApiClient['history'] = (id, from, to) =>
    this.send({ method: 'GET', path: `/patients/${enc(id)}/history?${range(from, to)}`, schema: HistoryResponseSchema });
  historyCsv: ApiClient['historyCsv'] = async (id, from, to) =>
    (await this.raw({ method: 'GET', path: `/patients/${enc(id)}/history.csv?${range(from, to)}` }, 'text/csv')).blob();
  activity: ApiClient['activity'] = (id, cursor) => this.send({
    method: 'GET', path: `/patients/${enc(id)}/activity${cursor ? `?cursor=${enc(cursor)}` : ''}`, schema: ActivityPageSchema,
  });
  members: ApiClient['members'] = (id) => this.send({ method: 'GET', path: `/patients/${enc(id)}/members`, schema: MembersResponseSchema });
  createInvite: ApiClient['createInvite'] = (id, body) =>
    this.send({ method: 'POST', path: `/patients/${enc(id)}/invites`, schema: InviteSchema, body });
  acceptInvite: ApiClient['acceptInvite'] = (token, key) =>
    this.send({ method: 'POST', path: `/invites/${enc(token)}/accept`, schema: AcceptInviteResponseSchema, body: {}, headers: idem(key) });
  removeMember: ApiClient['removeMember'] = async (id, userId, key) => {
    await this.send({ method: 'DELETE', path: `/patients/${enc(id)}/members/${enc(userId)}`, schema: OkSchema, headers: idem(key) });
  };
  memberResetLink: ApiClient['memberResetLink'] = (id, userId) => this.send({
    method: 'POST', path: `/patients/${enc(id)}/members/${enc(userId)}/password-reset`, schema: PasswordResetLinkSchema,
  });
  claimDevice: ApiClient['claimDevice'] = (body) => this.send({ method: 'POST', path: '/devices/claim', schema: PairingSchema, body });
  pairing: ApiClient['pairing'] = (id) => this.send({ method: 'GET', path: `/pairing/${enc(id)}`, schema: PairingSchema });
  unpairDevice: ApiClient['unpairDevice'] = async (id, key) => {
    await this.send({ method: 'DELETE', path: `/patients/${enc(id)}/device`, schema: OkSchema, headers: idem(key) });
  };
  deviceCommand: ApiClient['deviceCommand'] = async (id, type, key) => {
    await this.send({ method: 'POST', path: `/patients/${enc(id)}/device/commands`, schema: OkSchema, body: { type }, headers: idem(key) });
  };
  slots: ApiClient['slots'] = (id) => this.send({ method: 'GET', path: `/patients/${enc(id)}/slots`, schema: SlotsResponseSchema });
  refill: ApiClient['refill'] = async (id) =>
    (await this.send({ method: 'GET', path: `/patients/${enc(id)}/refill`, schema: RefillResponseSchema })).session;
  refillStep: ApiClient['refillStep'] = async (id, step, key) => (await this.send({
    method: 'POST', path: `/patients/${enc(id)}/refill/${step}`, schema: RefillResponseSchema, body: {}, headers: idem(key),
  })).session;
  lineStatus: ApiClient['lineStatus'] = (id) => this.send({ method: 'GET', path: `/patients/${enc(id)}/line`, schema: LineStatusSchema });
  lineLinkCode: ApiClient['lineLinkCode'] = (target) => (target
    ? this.send({ method: 'POST', path: `/patients/${enc(target.patientId)}/line/link-code`, schema: LinkCodeResponseSchema, body: { purpose: target.purpose } })
    : this.send({ method: 'POST', path: '/me/line/link-code', schema: LinkCodeResponseSchema }));
  unlinkLineGroup: ApiClient['unlinkLineGroup'] = async (id, key) => {
    await this.send({ method: 'DELETE', path: `/patients/${enc(id)}/line/group`, schema: OkSchema, headers: idem(key) });
  };
  vapidKey: ApiClient['vapidKey'] = async () => {
    try {
      return (await this.send({ method: 'GET', path: '/push/vapid-key', schema: VapidKeyResponseSchema })).publicKey;
    } catch (err) {
      // 404: the server has no push keys (allowed outside production), so the app offers no push
      if (err instanceof ApiError && err.code === 'NOT_FOUND') return null;
      throw err;
    }
  };
  savePushSubscription: ApiClient['savePushSubscription'] = async (body, key) => {
    await this.send({ method: 'POST', path: '/push/subscriptions', schema: OkSchema, body, headers: idem(key) });
  };
  deletePushSubscription: ApiClient['deletePushSubscription'] = async (endpoint, key) => {
    await this.send({ method: 'DELETE', path: '/push/subscriptions', schema: OkSchema, body: { endpoint }, headers: idem(key) });
  };
}
