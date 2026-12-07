import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  AcceptInviteResponseSchema, DEFAULT_SCHEDULE, InviteSchema, MembersResponseSchema, PATIENTS_PER_USER_MAX, PatientListSchema,
} from '@yajai/contract';
import { insertPatient } from '../src/db/repositories/patients';
import { auditLog, invites } from '../src/db/schema';
import { addMember, createPatient, idem, registerAgent, startHarness, type Agent, type Harness } from './harness';

let h: Harness;
let a: Agent;
let pid: string;

beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });
beforeEach(async () => {
  h.clock.set('2026-12-06', '09:00');
  a = await registerAgent(h.app, 'น้องเอ');
  pid = await createPatient(a);
});

const invite = (agent: Agent, body: object = {}) =>
  agent.call({ method: 'POST', url: `/api/v1/patients/${pid}/invites`, headers: idem(), payload: body });
const tokenOf = (url: string) => url.split('/#/invite/')[1] ?? '';
const accept = (agent: Agent, token: string) =>
  agent.call({ method: 'POST', url: `/api/v1/invites/${token}/accept`, headers: idem() });
const members = async (agent: Agent) =>
  MembersResponseSchema.parse((await agent.call({ method: 'GET', url: `/api/v1/patients/${pid}/members` })).json()).items;
const remove = (agent: Agent, userId: string) =>
  agent.call({ method: 'DELETE', url: `/api/v1/patients/${pid}/members/${userId}`, headers: idem() });

async function newInviteToken(body: object = {}): Promise<string> {
  const res = await invite(a, body);
  expect(res.statusCode).toBe(201);
  return tokenOf(InviteSchema.parse(res.json()).url);
}

describe('invite links (FR-SET-1)', () => {
  it('lets a new caregiver join once with the role and relation of the invite', async () => {
    const res = await invite(a, { relation: 'ลูกสาว' });
    const body = InviteSchema.parse(res.json());
    expect(body.url).toMatch(/^https:\/\/yajai\.test\/#\/invite\/[\w-]{43}$/);
    expect(body.expiresAt).toBe('2026-12-13T02:00:00.000Z');
    const b = await registerAgent(h.app, 'น้องบี');
    h.clock.set('2026-12-06', '09:05'); // members list oldest first; the same instant would tie on random ids
    const joined = await accept(b, tokenOf(body.url));
    expect([joined.statusCode, AcceptInviteResponseSchema.parse(joined.json()).patientId]).toEqual([200, pid]);
    expect((await members(b)).map((m) => [m.displayName, m.role, m.relation, m.isMe])).toEqual([
      ['น้องเอ', 'caregiver', null, false], ['น้องบี', 'caregiver', 'ลูกสาว', true],
    ]);
    const c = await registerAgent(h.app, 'น้องซี');
    const again = await accept(c, tokenOf(body.url));
    expect([again.statusCode, again.json().error.code]).toEqual([410, 'INVITE_INVALID']);
  });

  it('stores only a hash of the token', async () => {
    const token = await newInviteToken();
    const rows = await h.db.select().from(invites).where(eq(invites.patientId, pid));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tokenHash).not.toContain(token);
    expect(rows[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses an invite after 7 days and an unknown token', async () => {
    const token = await newInviteToken();
    h.clock.set('2026-12-13', '09:00');
    const b = await registerAgent(h.app);
    expect((await accept(b, token)).json().error.code).toBe('INVITE_INVALID');
    expect((await accept(b, 'x'.repeat(43))).statusCode).toBe(410);
  });

  it('invites a patient-role member who can view but not manage members', async () => {
    const token = await newInviteToken({ role: 'patient' });
    const p = await registerAgent(h.app, 'คุณยาย');
    await accept(p, token);
    expect((await members(p)).find((m) => m.isMe)?.role).toBe('patient');
    expect((await invite(p)).json().error.code).toBe('FORBIDDEN');
    expect((await remove(p, a.id)).json().error.code).toBe('FORBIDDEN');
  });

  it('keeps an invite unused when an existing member opens it', async () => {
    const token = await newInviteToken();
    expect(AcceptInviteResponseSchema.parse((await accept(a, token)).json()).patientId).toBe(pid);
    const b = await registerAgent(h.app);
    expect((await accept(b, token)).statusCode).toBe(200);
  });

  it('hides the team from outsiders and requires sign-in to accept', async () => {
    const outsider = await registerAgent(h.app);
    expect((await outsider.call({ method: 'GET', url: `/api/v1/patients/${pid}/members` })).statusCode).toBe(404);
    expect((await invite(outsider)).statusCode).toBe(404);
    const token = await newInviteToken();
    const anon = await h.app.inject({ method: 'POST', url: `/api/v1/invites/${token}/accept`, headers: idem() });
    expect(anon.statusCode).toBe(401);
  });
});

describe('removing members (FR-SET-1)', () => {
  it('removes a member and writes audit rows', async () => {
    const b = await registerAgent(h.app);
    await accept(b, await newInviteToken());
    expect((await remove(a, b.id)).json()).toEqual({ ok: true });
    expect((await members(a)).map((m) => m.userId)).toEqual([a.id]);
    expect((await b.call({ method: 'GET', url: `/api/v1/patients/${pid}/members` })).statusCode).toBe(404);
    const actions = (await h.db.select().from(auditLog).where(eq(auditLog.targetId, pid))).map((x) => x.action);
    expect(actions).toEqual(expect.arrayContaining(['member.invite', 'member.join', 'member.remove']));
  });

  it('always keeps at least one caregiver', async () => {
    const r = await remove(a, a.id);
    expect([r.statusCode, r.json().error.code]).toEqual([409, 'LAST_CAREGIVER']);
    const p = await registerAgent(h.app);
    await addMember(h.db, pid, p.id, 'patient');
    expect((await remove(a, p.id)).statusCode).toBe(200);
    const b = await registerAgent(h.app);
    await accept(b, await newInviteToken());
    expect((await remove(b, a.id)).statusCode).toBe(200);
    expect((await remove(b, b.id)).json().error.code).toBe('LAST_CAREGIVER');
  });

  it('answers 404 for someone who is not a member', async () => {
    const outsider = await registerAgent(h.app);
    expect((await remove(a, outsider.id)).json().error.code).toBe('NOT_FOUND');
  });
});

describe('patients per account cap (BRD 15 Q16)', () => {
  async function fillUp(userId: string) {
    const at = h.clock.now();
    for (let i = 0; i < PATIENTS_PER_USER_MAX - 1; i++) {
      await insertPatient(h.db, {
        displayName: `ผู้ใช้ยา ${i}`, initial: 'ผ', age: null, phone: null, healthNoteEnc: null,
        schedule: DEFAULT_SCHEDULE, consentAt: at, createdBy: userId, self: false,
      });
    }
  }

  // Regression: the 51st patient used to be created and then silently left out of the overview.
  it('refuses to create a patient beyond the cap instead of hiding it', async () => {
    await fillUp(a.id);
    const res = await a.call({ method: 'POST', url: '/api/v1/patients', payload: { displayName: 'เกิน', consent: true } });
    expect([res.statusCode, res.json().error.code]).toEqual([409, 'PATIENT_LIMIT_REACHED']);
    const list = PatientListSchema.parse((await a.call({ method: 'GET', url: '/api/v1/patients' })).json());
    expect(list.items).toHaveLength(PATIENTS_PER_USER_MAX);
  });

  it('refuses to join beyond the cap and leaves the invite usable', async () => {
    const token = await newInviteToken();
    const b = await registerAgent(h.app);
    await createPatient(b);
    await fillUp(b.id);
    expect((await accept(b, token)).json().error.code).toBe('PATIENT_LIMIT_REACHED');
    const c = await registerAgent(h.app);
    expect((await accept(c, token)).statusCode).toBe(200);
  });
});
