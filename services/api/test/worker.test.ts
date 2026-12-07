import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { RoundDetailResponseSchema, TodayResponseSchema, type PushPayload } from '@yajai/contract';
import { upsertLineLink, setPatientGroup } from '../src/db/repositories/line';
import { updateEscalationSettings } from '../src/db/repositories/patients';
import { upsertSubscription } from '../src/db/repositories/push';
import { auditLog, devices, notifications, pushSubscriptions, roundRecords, urgentAlerts } from '../src/db/schema';
import type { OutboxEntry } from '../src/notify/logNotifier';
import type { Notifier, SendResult } from '../src/notify/notifier';
import { Worker } from '../src/worker';
import {
  addMedication, addMember, createPatient, idem, registerAgent, startDevice, startHarness, type Agent, type Harness,
} from './harness';

let h: Harness;
let nongA: Agent;
let yai: Agent;
let pid: string;
let worker: Worker;
const D = '2026-12-06';

beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });
beforeEach(async () => {
  h.clock.set(D, '11:50');
  h.outbox.outbox.length = 0;
  await h.db.delete(notifications);
  nongA = await registerAgent(h.app, 'น้องเอ');
  yai = await registerAgent(h.app, 'คุณยาย');
  pid = await createPatient(nongA);
  await addMember(h.db, pid, yai.id, 'patient');
  await addMedication(h.db, pid, ['noon'], 2);
  const now = h.clock.now();
  // a different LINE id per test, since a LINE account links to one owner
  const tag = pid.slice(0, 8);
  await upsertLineLink(h.db, { ownerType: 'user', ownerId: nongA.id, lineUserId: `Ucare${tag}`, at: now });
  await upsertLineLink(h.db, { ownerType: 'patient', ownerId: pid, lineUserId: `Upat${tag}`, at: now });
  await setPatientGroup(h.db, { patientId: pid, lineGroupId: `Cgroup${tag}`, name: 'บ้านเรา', at: now });
  await upsertSubscription(h.db, { userId: nongA.id, endpoint: `https://push.test/${tag}/care`, p256dh: 'p', auth: 'a', userAgent: null });
  await upsertSubscription(h.db, { userId: yai.id, endpoint: `https://push.test/${tag}/yai`, p256dh: 'p', auth: 'a', userAgent: null });
  worker = new Worker(h.deps, h.app.log);
});

const tag = () => pid.slice(0, 8);
const at = async (hhmm: string, date = D) => { h.clock.set(date, hhmm); return worker.tick(); };
/** This test's outbox entries since the last call, as "line:<to>" / "push:<endpoint tail>" (earlier tests' patients still exist). */
let seen = 0;
const mine = (e: OutboxEntry) => (e.kind === 'line_push' ? e.to.endsWith(tag()) : e.kind === 'web_push' && e.endpoint.includes(tag()));
const fresh = (): string[] => {
  const out = h.outbox.outbox.slice(seen).filter(mine).map((e: OutboxEntry) => {
    if (e.kind === 'line_push') return `line:${e.to.replace(tag(), '')}`;
    if (e.kind === 'web_push') return `push:${e.endpoint.split('/').pop() ?? ''}`;
    return `reply:${e.replyToken}`;
  });
  seen = h.outbox.outbox.length;
  return out.sort();
};
const lineTextTo = (to: string) => JSON.stringify(h.outbox.outbox.filter((e) => e.kind === 'line_push' && e.to === to).map((e) => e.kind === 'line_push' ? e.messages : []));
beforeEach(() => { seen = 0; });

describe('escalation ladder (BRD 4.3)', () => {
  it('sends each step to its recipients on its channels, once', async () => {
    await at('11:59');
    expect(fresh()).toEqual([]);
    await at('12:00');
    expect(fresh()).toEqual(['push:yai']);
    await at('12:10');
    expect(fresh()).toEqual(['line:Upat']);
    await at('12:20');
    expect(fresh()).toEqual(['line:Ucare', 'push:care']);
    await at('12:21');
    expect(fresh()).toEqual([]); // rule 7: nothing twice
    await at('12:30');
    expect(fresh()).toEqual(['line:Cgroup']);
    await at('13:00');
    expect(fresh()).toEqual(['line:Ucare', 'push:care']);
    expect(lineTextTo(`Ucare${tag()}`)).toContain('เตือนครั้งสุดท้าย');
  });

  it('shows on the round screen what went to whom, failed ones included (FR-D2-1, FR-LINE-8)', async () => {
    worker = new Worker({ ...h.deps, notifier: new ScriptedNotifier([{ ok: false, retry: false, gone: false, error: '400 bad' }]) }, h.app.log);
    await at('12:00');
    await at('12:20');
    const res = await nongA.call({ method: 'GET', url: `/api/v1/patients/${pid}/rounds/${D}/noon` });
    const steps = RoundDetailResponseSchema.parse(res.json()).round.steps;
    const of = (kind: string) => steps.find((st) => st.kind === kind)?.notifications.map((x) => `${x.channel}:${x.recipientName}:${x.status}`).sort();
    expect(of('device')).toEqual(['push:คุณยาย:failed']);
    expect(of('caregiver')).toEqual(['line:น้องเอ:sent', 'push:น้องเอ:sent']);
    expect(of('group')).toEqual([]);
  });

  it('after a restart late in a round, sends only the newest step per recipient (BRD Q23)', async () => {
    await at('12:40');
    expect(fresh()).toEqual(['line:Cgroup', 'line:Ucare', 'line:Upat', 'push:care']);
    const rows = await h.db.select().from(notifications).where(eq(notifications.patientId, pid));
    expect(new Set(rows.map((r) => r.step))).toEqual(new Set(['repeat', 'caregiver', 'group']));
  });

  it('keeps drug names and the phone out of group messages by default (rule 6)', async () => {
    await at('12:30');
    const group = lineTextTo(`Cgroup${tag()}`);
    expect(group).toContain('2 เม็ด');
    expect(group).not.toContain('ยาทดสอบ');
    expect(group).not.toContain('tel:');
    expect(lineTextTo(`Ucare${tag()}`)).toContain('ยาทดสอบ');
  });

  it('stops once the round has an outcome and closes the group thread (rule 1)', async () => {
    await at('12:30');
    fresh();
    h.clock.set(D, '12:39');
    const res = await nongA.call({ method: 'POST', url: `/api/v1/patients/${pid}/rounds/${D}/noon/confirm`, headers: idem(), payload: {} });
    expect(res.statusCode).toBe(200);
    await at('12:40');
    expect(fresh()).toEqual(['line:Cgroup']);
    expect(lineTextTo(`Cgroup${tag()}`)).toContain('ปิดรอบ');
    await at('13:00');
    await at('14:30');
    expect(fresh()).toEqual([]);
  });

  it('closes an unanswered round as missed by the system, then tells the group (close step)', async () => {
    await at('12:30');
    fresh();
    await at('14:00');
    expect(fresh()).toEqual(['line:Cgroup']);
    const [rec] = await h.db.select().from(roundRecords).where(and(eq(roundRecords.patientId, pid), eq(roundRecords.date, D)));
    expect(rec).toMatchObject({ outcome: 'missed', via: 'system' });
    expect(rec?.outcomeAt?.toISOString()).toBe(new Date('2026-12-06T07:00:00.000Z').toISOString());
    const audits = await h.db.select().from(auditLog).where(eq(auditLog.targetId, `${pid}/${D}_noon`));
    expect(audits.map((a) => [a.actorType, a.action])).toContainEqual(['system', 'round.close']);
  });

  it('tells the group a round was taken only when the setting is on, and only soon after (rule 5)', async () => {
    await updateEscalationSettings(h.db, pid, { notifyGroupOnTaken: true }, h.clock.now());
    h.clock.set(D, '12:05');
    await nongA.call({ method: 'POST', url: `/api/v1/patients/${pid}/rounds/${D}/noon/confirm`, headers: idem(), payload: {} });
    await at('12:06');
    expect(fresh()).toEqual(['line:Cgroup']); // the outcome came before the first tick: no reminder at all
    expect(lineTextTo(`Cgroup${tag()}`)).toContain('✓');
  });
});

describe('urgent alerts (BRD 4.6)', () => {
  it('raises once per missed streak, repeats every 60 minutes twice, and stops on ack', async () => {
    await at('14:01', '2026-12-07'); // 6 Dec noon and 7 Dec noon both closed with no outcome
    const first = fresh();
    expect(first).toEqual(['line:Cgroup', 'line:Ucare', 'push:care']);
    expect(lineTextTo(`Ucare${tag()}`)).toContain('แจ้งด่วน');
    await at('14:30', '2026-12-07');
    expect(fresh()).toEqual([]);
    await at('15:01', '2026-12-07');
    expect(fresh()).toEqual(['line:Ucare', 'push:care']);
    await at('16:01', '2026-12-07');
    expect(fresh()).toEqual(['line:Ucare', 'push:care']);
    await at('17:01', '2026-12-07');
    expect(fresh()).toEqual([]);
    const today = TodayResponseSchema.parse((await nongA.call({ method: 'GET', url: `/api/v1/patients/${pid}/today` })).json());
    expect(today.urgent?.notified.sort()).toEqual(['น้องเอ', 'บ้านเรา']); // the group by its name
    const [alert] = await h.db.select().from(urgentAlerts).where(eq(urgentAlerts.patientId, pid));
    expect(alert).toMatchObject({ lastMissedRound: '2026-12-07_noon', renotifyCount: 2 });
  });

  it('does not alert the group at night (BRD Q1)', async () => {
    await updateEscalationSettings(h.db, pid, { nightStart: '13:00', nightEnd: '06:00' }, h.clock.now());
    await at('14:01', '2026-12-07');
    expect(fresh()).toEqual(['line:Ucare', 'push:care']);
  });

  it('sends nothing once acknowledged', async () => {
    await at('14:01', '2026-12-07');
    fresh();
    const res = await nongA.call({ method: 'POST', url: `/api/v1/patients/${pid}/urgent/ack`, headers: idem(), payload: { lastMissedRound: '2026-12-07_noon' } });
    expect(res.statusCode).toBe(200);
    await at('15:01', '2026-12-07');
    expect(fresh()).toEqual([]);
  });
});

describe('notes from device events (BRD 4.7, Q19)', () => {
  async function pairedDevice() {
    const { sim, creds } = await startDevice(h);
    await h.db.update(devices).set({ patientId: pid }).where(eq(devices.id, creds.deviceId));
    return sim;
  }

  it('tells caregivers once when pills sit in the tray', async () => {
    const sim = await pairedDevice();
    h.clock.set(D, '12:11');
    await sim.emit({ type: 'tray_timeout', payload: { date: D, round: 'noon' } });
    await sim.emit({ type: 'tray_timeout', payload: { date: D, round: 'noon' } });
    await at('12:11');
    expect(fresh().filter((x) => x !== 'line:Upat')).toEqual(['line:Ucare', 'push:care']);
    expect(lineTextTo(`Ucare${tag()}`)).toContain('ยาค้างที่ถาด');
  });

  it('tells caregivers when the device dispenses a round that was already closed as missed', async () => {
    const sim = await pairedDevice();
    h.clock.set(D, '14:30');
    await sim.emit({ type: 'dispensed', payload: { date: D, round: 'noon', slot: 1, byButton: true } });
    await worker.tick();
    expect(fresh()).toContain('line:Ucare');
    expect(lineTextTo(`Ucare${tag()}`)).toContain('หลังปิดรอบ');
  });

  it('says nothing when the round was already confirmed by someone', async () => {
    const sim = await pairedDevice();
    h.clock.set(D, '11:55');
    const skip = await nongA.call({ method: 'POST', url: `/api/v1/patients/${pid}/rounds/${D}/noon/skip`, headers: idem(), payload: { reason: 'away' } });
    expect(skip.statusCode).toBe(200);
    await sim.emit({ type: 'dispensed', payload: { date: D, round: 'noon', slot: 1, byButton: true } });
    await worker.tick();
    expect(fresh()).toEqual([]);
  });
});

/** A notifier that answers this test's sends from a script, then succeeds; other patients' sends succeed. */
class ScriptedNotifier implements Notifier {
  constructor(private readonly script: SendResult[]) {}
  private next = async (address: string): Promise<SendResult> => (address.includes(tag()) ? this.script.shift() : undefined) ?? { ok: true };
  pushLine = (to: string) => this.next(to);
  replyLine = async () => ({ ok: true }) as const;
  pushWeb = (t: { endpoint: string }, _p: PushPayload) => this.next(t.endpoint);
}

describe('sender (FR-LINE-8, FR-PUSH-3)', () => {
  const busy: SendResult = { ok: false, retry: true, gone: false, error: '503 busy' };

  it('retries after 5, 30 and 120 seconds, then marks the message failed', async () => {
    const notifier = new ScriptedNotifier([busy, busy, busy, busy]);
    worker = new Worker({ ...h.deps, notifier }, h.app.log);
    await at('12:10');
    const row = async () => (await h.db.select().from(notifications).where(and(eq(notifications.patientId, pid), eq(notifications.step, 'repeat'))))[0];
    expect(await row()).toMatchObject({ status: 'pending', attempts: 1 });
    for (const wait of [5_000, 30_000, 120_000]) {
      h.clock.advance(wait - 1);
      await worker.tick();
      h.clock.advance(1);
      await worker.tick();
    }
    expect(await row()).toMatchObject({ status: 'failed', attempts: 4, error: '503 busy' });
  });

  it('sends on a later attempt after a passing failure', async () => {
    worker = new Worker({ ...h.deps, notifier: new ScriptedNotifier([busy]) }, h.app.log);
    await at('12:10');
    h.clock.advance(5_000);
    await worker.tick();
    const [row] = await h.db.select().from(notifications).where(and(eq(notifications.patientId, pid), eq(notifications.step, 'repeat')));
    expect(row).toMatchObject({ status: 'sent', attempts: 2, error: null });
  });

  it('deletes a push subscription the push service no longer knows, and fails what was queued for it', async () => {
    worker = new Worker({ ...h.deps, notifier: new ScriptedNotifier([{ ok: false, retry: false, gone: true, error: '410 gone' }]) }, h.app.log);
    await at('12:00');
    const subs = await h.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, yai.id));
    expect(subs).toEqual([]);
    const [row] = await h.db.select().from(notifications).where(and(eq(notifications.patientId, pid), eq(notifications.step, 'device')));
    expect(row).toMatchObject({ status: 'failed', error: '410 gone' });
  });

  it('ticks on its own once started, and stops cleanly', async () => {
    h.clock.set(D, '12:00');
    worker.start(10);
    worker.start(10); // a second start does nothing
    await vi.waitFor(() => { expect(fresh()).toContain('push:yai'); }, { timeout: 5000 });
    await worker.stop();
    const before = h.outbox.outbox.length;
    h.clock.set(D, '12:10');
    await new Promise((r) => { setTimeout(r, 50); });
    expect(h.outbox.outbox.length).toBe(before);
  });

  it('does not plan a patient another worker holds', async () => {
    const reports = await Promise.all([worker.tick(), new Worker(h.deps, h.app.log).tick()]);
    expect(reports.every((r) => r.errors === 0)).toBe(true);
  });
});
