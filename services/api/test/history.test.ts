import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ActivityPageSchema, HistoryResponseSchema, type ActivityItem } from '@yajai/contract';
import { addMedication, addMember, createPatient, idem, registerAgent, startHarness, type Agent, type Harness } from './harness';

let h: Harness;
let a: Agent;
let pid: string;
const D = '2026-12-06';

beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.close(); });
beforeEach(async () => {
  h.clock.set(D, '12:22');
  a = await registerAgent(h.app);
  pid = await createPatient(a);
  await addMedication(h.db, pid, ['morning', 'noon']);
});

const url = (path: string) => `/api/v1/patients/${pid}/${path}`;
const act = (kind: string, date: string, round: string, payload: object = {}) =>
  a.call({ method: 'POST', url: url(`rounds/${date}/${round}/${kind}`), headers: idem(), payload });
const history = async (from: string, to: string) =>
  HistoryResponseSchema.parse((await a.call({ method: 'GET', url: url(`history?from=${from}&to=${to}`) })).json());
const activity = async (cursor?: string, limit = 20) =>
  ActivityPageSchema.parse((await a.call({ method: 'GET', url: url(`activity?limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`) })).json());

describe('history grid (FR-HIS-1, FR-HIS-2)', () => {
  it('gives a cell per round with meds, adherence by BRD 4.9 and counts', async () => {
    await act('confirm', D, 'noon');
    h.clock.set('2026-12-07', '09:00');
    await act('skip', '2026-12-07', 'morning', { reason: 'doctor' });
    const g = await history(D, '2026-12-07');
    expect(g.rounds).toEqual(['morning', 'noon']);
    expect(g.days.map((d) => d.cells.map((c) => `${c.round}:${c.state}`))).toEqual([
      ['morning:missed', 'noon:confirmed'], ['morning:skipped', 'noon:upcoming'],
    ]);
    expect(g.adherence).toEqual({ taken: 1, total: 2, percent: 50 });
    expect(g.counts).toMatchObject({ missed: 1, confirmed: 1, skipped: 1, upcoming: 1 });
  });

  it('refuses ranges longer than 31 days or backwards', async () => {
    expect((await a.call({ method: 'GET', url: url('history?from=2026-10-01&to=2026-12-06') })).statusCode).toBe(400);
    expect((await a.call({ method: 'GET', url: url('history?from=2026-12-06&to=2026-12-01') })).statusCode).toBe(400);
  });

  it('is visible to the patient and hidden from strangers (BRD 9.4)', async () => {
    const patient = await registerAgent(h.app);
    await addMember(h.db, pid, patient.id, 'patient');
    expect((await patient.call({ method: 'GET', url: url(`history?from=${D}&to=${D}`) })).statusCode).toBe(200);
    const stranger = await registerAgent(h.app);
    expect((await stranger.call({ method: 'GET', url: url(`history?from=${D}&to=${D}`) })).statusCode).toBe(404);
  });
});

describe('CSV export (FR-HIS-4)', () => {
  it('has a BOM, the Thai header and one line per started round', async () => {
    await act('skip', D, 'noon', { reason: 'hospital' });
    const res = await a.call({ method: 'GET', url: url(`history.csv?from=${D}&to=${D}`) });
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    const lines = res.body.split('\r\n');
    expect(lines[0]?.charCodeAt(0)).toBe(0xfeff);
    expect(lines[0]?.slice(1)).toBe('วันที่,รอบ,เวลานัด,ผล,เวลาที่บันทึก,ผู้บันทึก,ช่องทาง,เหตุผลที่ข้าม');
    expect(lines.slice(1, 3)).toEqual([
      '2026-12-06,เช้า,08:00,พลาด,,,,',
      '2026-12-06,กลางวัน,12:00,ข้าม,12:22,น้องเอ,app,อยู่โรงพยาบาล',
    ]);
  });
});

describe('activity feed (FR-HIS-3)', () => {
  it('merges round outcomes and app actions newest first, paging without gaps or repeats', async () => {
    await act('confirm', D, 'noon');
    h.clock.set(D, '12:30');
    await a.call({ method: 'PATCH', url: url('settings'), headers: idem(), payload: { escalation: { group: 45 } } });
    h.clock.set(D, '12:40');
    await a.call({ method: 'POST', url: url('medications'), headers: idem(), payload: { name: 'วิตามิน', perDose: 1, rounds: ['evening'], food: 'none' } });
    const seen: ActivityItem[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 5; i++) {
      const page = await activity(cursor, 1);
      seen.push(...page.items);
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    expect(seen.map((x) => x.kind)).toEqual(['medication_create', 'settings_update', 'round']);
    expect(seen[0]).toMatchObject({ subject: 'วิตามิน', by: { name: 'น้องเอ' } });
    expect(seen[2]).toMatchObject({ outcome: 'confirmed', date: D, round: 'noon', via: 'app' });
  });

  it('pages through items that share the same instant', async () => {
    for (const name of ['ก', 'ข', 'ค']) {
      await a.call({ method: 'POST', url: url('medications'), headers: idem(), payload: { name, perDose: 1, rounds: ['evening'], food: 'none' } });
    }
    const names: (string | null)[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 5; i++) {
      const page = await activity(cursor, 1);
      names.push(...page.items.map((x) => (x.kind === 'round' ? null : x.subject)));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    expect([...names].sort()).toEqual(['ก', 'ข', 'ค']);
  });

  it('rejects a malformed cursor', async () => {
    const res = await a.call({ method: 'GET', url: url('activity?cursor=not-a-cursor') });
    expect([res.statusCode, res.json().error.code]).toEqual([400, 'VALIDATION_FAILED']);
  });
});
