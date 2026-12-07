/** `ApiClient` over HTTP: same origin (BRD 7.1 D6), cookie session, every answer parsed with the contract. */
import {
  API_PREFIX, ApiErrorBodySchema, IDEMPOTENCY_HEADER, MeSchema, OkSchema, PatientListSchema, PatientSchema,
  RoundActionResponseSchema, RoundDetailResponseSchema, TodayResponseSchema,
} from '@yajai/contract';
import type { z } from 'zod';
import { m } from '../messages';
import { ApiError, type ApiClient } from './client';

type Fetch = typeof fetch;

interface Request<S extends z.ZodType> {
  method: 'GET' | 'POST';
  path: string;
  schema: S;
  body?: unknown;
  headers?: Record<string, string>;
}

export class HttpApiClient implements ApiClient {
  constructor(private readonly base = API_PREFIX, private readonly fetchFn: Fetch = (...a) => fetch(...a)) {}

  private async send<S extends z.ZodType>(r: Request<S>): Promise<z.infer<S>> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.base}${r.path}`, {
        method: r.method,
        credentials: 'same-origin',
        headers: { accept: 'application/json', ...(r.body === undefined ? {} : { 'content-type': 'application/json' }), ...r.headers },
        body: r.body === undefined ? undefined : JSON.stringify(r.body),
      });
    } catch (err) {
      throw new ApiError('INTERNAL', m.common.network, 0, { cause: String(err) });
    }
    // a body that is not JSON (e.g. a proxy error page) is handled below as an unexpected answer
    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const parsed = ApiErrorBodySchema.safeParse(json);
      if (parsed.success) throw new ApiError(parsed.data.error.code, parsed.data.error.message, res.status, parsed.data.error.details);
      throw new ApiError('INTERNAL', m.common.unexpected, res.status);
    }
    const parsed = r.schema.safeParse(json);
    if (!parsed.success) throw new ApiError('INTERNAL', m.common.unexpected, res.status, { issues: parsed.error.issues });
    return parsed.data;
  }

  me = () => this.send({ method: 'GET', path: '/auth/me', schema: MeSchema });
  register: ApiClient['register'] = (body) => this.send({ method: 'POST', path: '/auth/register', schema: MeSchema, body });
  login: ApiClient['login'] = (body) => this.send({ method: 'POST', path: '/auth/login', schema: MeSchema, body });
  logout = async () => { await this.send({ method: 'POST', path: '/auth/logout', schema: OkSchema }); };
  listPatients = async () => (await this.send({ method: 'GET', path: '/patients', schema: PatientListSchema })).items;
  createPatient: ApiClient['createPatient'] = (body) => this.send({ method: 'POST', path: '/patients', schema: PatientSchema, body });
  today: ApiClient['today'] = (id) => this.send({ method: 'GET', path: `/patients/${encodeURIComponent(id)}/today`, schema: TodayResponseSchema });
  round: ApiClient['round'] = (id, date, round) =>
    this.send({ method: 'GET', path: `/patients/${encodeURIComponent(id)}/rounds/${date}/${round}`, schema: RoundDetailResponseSchema });
  confirm: ApiClient['confirm'] = async (id, date, round, key) => (await this.send({
    method: 'POST', path: `/patients/${encodeURIComponent(id)}/rounds/${date}/${round}/confirm`,
    schema: RoundActionResponseSchema, body: {}, headers: { [IDEMPOTENCY_HEADER]: key },
  })).round;
}
