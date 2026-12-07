/**
 * A test account with sample data, made through the public API so it works against any running YaJai
 * (local dev at :5180 through the Vite proxy, or the real server). Safe to run again: an existing account
 * logs in, an existing sample patient is kept.
 *
 *   SEED_URL=http://localhost:5180 TEST_EMAIL=wathinee.m@yajai.test TEST_PASSWORD=... \
 *     pnpm seed-test-account
 *
 * The password comes only from the environment; it is never stored in the repo.
 */
import {
  API_PREFIX, ApiErrorBodySchema, IDEMPOTENCY_HEADER, MedicationListSchema, MedicationSaveResponseSchema, MeSchema, PatientListSchema, PatientSchema,
  SESSION_COOKIE, type MedicationBody,
} from '@yajai/contract';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

const EnvSchema = z.object({
  SEED_URL: z.string().url().default('http://localhost:5180'),
  TEST_EMAIL: z.string().email(),
  TEST_PASSWORD: z.string().min(8),
  TEST_NAME: z.string().min(1).default('วธินี (ทดสอบ)'),
});

const PATIENT_NAME = 'คุณยายทดสอบ';
const SAMPLE_MEDS: MedicationBody[] = [
  { name: 'ยาลดความดัน', dose: '5 mg', perDose: 1, rounds: ['morning'], food: 'after' },
  { name: 'ยาเบาหวาน', dose: '500 mg', perDose: 1, rounds: ['morning', 'evening'], food: 'after' },
  { name: 'วิตามินบี', perDose: 1, rounds: ['noon'], food: 'none' },
  { name: 'ยาช่วยนอนหลับ', perDose: 1, rounds: ['bedtime'], food: 'none', note: 'ตามแพทย์สั่ง' },
];

class Client {
  private cookie = '';
  constructor(private readonly base: string) {}

  /** One API call; answers the status and JSON body, keeping the session cookie. */
  async call(method: string, path: string, body?: unknown): Promise<{ status: number; json: unknown }> {
    const res = await fetch(`${this.base.replace(/\/$/, '')}${API_PREFIX}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...(method === 'GET' ? {} : { [IDEMPOTENCY_HEADER]: randomUUID() }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
    if (set) this.cookie = set.split(';')[0] ?? '';
    return { status: res.status, json: await res.json() };
  }

  async ok<S extends z.ZodType>(schema: S, method: string, path: string, body?: unknown): Promise<z.infer<S>> {
    const r = await this.call(method, path, body);
    if (r.status >= 300) throw new Error(`${method} ${path} answered ${r.status}: ${JSON.stringify(r.json)}`);
    return schema.parse(r.json);
  }
}

/** Register, or log in when the email is already taken. */
async function signIn(api: Client, env: z.infer<typeof EnvSchema>): Promise<z.infer<typeof MeSchema>> {
  const reg = await api.call('POST', '/auth/register', { email: env.TEST_EMAIL, password: env.TEST_PASSWORD, displayName: env.TEST_NAME });
  if (reg.status === 201) return MeSchema.parse(reg.json);
  const err = ApiErrorBodySchema.safeParse(reg.json);
  if (!err.success || err.data.error.code !== 'EMAIL_TAKEN') throw new Error(`register answered ${reg.status}: ${JSON.stringify(reg.json)}`);
  return api.ok(MeSchema, 'POST', '/auth/login', { email: env.TEST_EMAIL, password: env.TEST_PASSWORD });
}

async function main(): Promise<void> {
  const env = EnvSchema.parse(process.env);
  const api = new Client(env.SEED_URL);
  const me = await signIn(api, env);
  const { items } = await api.ok(PatientListSchema, 'GET', '/patients');
  const patient = items.find((p) => p.displayName === PATIENT_NAME)
    ?? await api.ok(PatientSchema, 'POST', '/patients', { displayName: PATIENT_NAME, age: 78, consent: true });
  const meds = await api.ok(MedicationListSchema, 'GET', `/patients/${patient.id}/medications`);
  for (const med of SAMPLE_MEDS) {
    if (meds.items.some((x) => x.name === med.name)) continue;
    await api.ok(MedicationSaveResponseSchema, 'POST', `/patients/${patient.id}/medications`, med);
  }
  console.warn(`ready: ${me.email} with patient "${patient.displayName}" and ${SAMPLE_MEDS.length} sample medications at ${env.SEED_URL}`);
}

main().catch((err: unknown) => {
  console.error(err instanceof z.ZodError ? z.prettifyError(err) : err);
  process.exit(1);
});
