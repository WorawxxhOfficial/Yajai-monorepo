/** History grid, adherence, CSV export and activity feed (FR-HIS-1…4, BRD 4.9). */
import {
  HISTORY_CSV_HEADER, OUTCOME_LABEL, ROUND_KEYS, ROUND_LABEL, SKIP_REASON_LABEL, type ActivityItem, type DateKey,
  type HistoryResponse, type RoundState,
} from '@yajai/contract';
import { adherence, addDays, daysBetween, fmtTime, required, type RoundView } from '@yajai/domain';
import type { Db } from '../db/client';
import { auditActivity, roundActivity, type ActivityCursor, type FeedAuditAction } from '../db/repositories/activity';
import type { PatientForUser } from '../db/repositories/patients';
import { roundRecordsBetween, type RoundRecordRow } from '../db/repositories/rounds';
import { userNames } from '../db/repositories/users';
import type { Deps } from '../deps';
import { AppError } from '../errors';
import { buildView, loadContext, recordKey, roundsOn } from './rounds';
import { roundRecordDto } from './views';

interface DayRound { view: RoundView; row: RoundRecordRow | undefined }

const ALL_STATES = ['on_time', 'late', 'confirmed', 'skipped', 'missed', 'upcoming', 'alerting'] as const satisfies readonly RoundState[];

/** Every round with meds between two dates (at most 31 days, checked by the contract), with its state now. */
async function roundsBetween(deps: Deps, db: Db, access: PatientForUser, from: DateKey, to: DateKey): Promise<DayRound[][]> {
  const now = deps.clock.now();
  const ctx = await loadContext(db, access, from);
  const rows = await roundRecordsBetween(db, [access.patient.id], from, to);
  const byKey = new Map(rows.map((r) => [recordKey(r.date, r.round), r]));
  return Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => {
    const date = addDays(from, i);
    return roundsOn(ctx, date).map((round) => {
      const row = byKey.get(recordKey(date, round));
      return { view: buildView(ctx, now, date, round, row), row };
    });
  });
}

/** GET /patients/:id/history: grid, adherence and counts (FR-HIS-1, FR-HIS-2). */
export async function historyGrid(deps: Deps, db: Db, access: PatientForUser, from: DateKey, to: DateKey): Promise<HistoryResponse> {
  const days = await roundsBetween(deps, db, access, from, to);
  const states = days.flat().map((d) => d.view.state);
  const used = new Set(days.flat().map((d) => d.view.round));
  const counts: Record<RoundState, number> = { on_time: 0, late: 0, confirmed: 0, skipped: 0, missed: 0, upcoming: 0, alerting: 0 };
  for (const s of ALL_STATES) counts[s] = states.filter((x) => x === s).length;
  return {
    from, to,
    rounds: ROUND_KEYS.filter((r) => used.has(r)),
    days: days.map((list, i) => ({ date: addDays(from, i), cells: list.map((d) => ({ round: d.view.round, state: d.view.state })) })),
    adherence: adherence(states),
    counts,
  };
}

/** Byte order mark: Excel needs it to read UTF-8 Thai text. */
const BOM = String.fromCharCode(0xfeff);
const DQ = String.fromCharCode(34);
const NEEDS_QUOTES = new RegExp(`[${DQ},\\r\\n]`);
const csvField = (v: string) => (NEEDS_QUOTES.test(v) ? DQ + v.split(DQ).join(DQ + DQ) + DQ : v);

/** GET /patients/:id/history.csv for the doctor visit (FR-HIS-4). */
export async function historyCsv(deps: Deps, db: Db, access: PatientForUser, from: DateKey, to: DateKey): Promise<string> {
  const rounds = (await roundsBetween(deps, db, access, from, to)).flat().filter((d) => d.view.state !== 'upcoming');
  const names = await userNames(db, [...new Set(rounds.map((d) => d.row?.byUserId).filter((x): x is string => !!x))]);
  const now = deps.clock.now();
  const lines = rounds.map(({ view, row }) => {
    const rec = row ? roundRecordDto(row, names, now) : null;
    return [
      view.date, ROUND_LABEL[view.round], fmtTime(view.start), view.state === 'alerting' || view.state === 'upcoming' ? '' : OUTCOME_LABEL[view.state],
      rec?.outcomeAt ? fmtTime(new Date(rec.outcomeAt)) : '', rec?.by?.name ?? '', rec?.via ?? '',
      rec?.skipReason ? SKIP_REASON_LABEL[rec.skipReason] : '',
    ].map(csvField).join(',');
  });
  return BOM + [HISTORY_CSV_HEADER.join(','), ...lines].join('\r\n') + '\r\n';
}

const encodeCursor = (c: ActivityCursor) => Buffer.from(JSON.stringify({ at: c.at.toISOString(), id: c.id })).toString('base64url');

/** A cursor is opaque to the client; anything that does not decode is VALIDATION_FAILED. */
function decodeCursor(raw: string | undefined): ActivityCursor | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch (err) {
    throw new AppError('VALIDATION_FAILED', { cursor: String(err) });
  }
  if (typeof v === 'object' && v !== null && 'at' in v && 'id' in v && typeof v.at === 'string' && typeof v.id === 'string') {
    const at = new Date(v.at);
    if (!Number.isNaN(at.getTime())) return { at, id: v.id };
  }
  throw new AppError('VALIDATION_FAILED', { cursor: 'malformed' });
}

const AUDIT_KIND: Record<FeedAuditAction, Exclude<ActivityItem['kind'], 'round'>> = {
  'urgent.ack': 'urgent_ack', 'medication.create': 'medication_create', 'medication.update': 'medication_update',
  'medication.delete': 'medication_delete', 'settings.update': 'settings_update',
};
const isFeedAction = (a: string): a is FeedAuditAction => a in AUDIT_KIND;

function subjectOf(details: Record<string, unknown>): string | null {
  const v = details.name ?? details.lastMissedRound;
  return typeof v === 'string' ? v : null;
}

/** Same order as the SQL keyset: newest first, then id descending (byte-wise, like COLLATE "C"). */
const byNewest = (a: { at: Date; id: string }, b: { at: Date; id: string }) =>
  b.at.getTime() - a.at.getTime() || (b.id > a.id ? 1 : b.id < a.id ? -1 : 0);

function roundFeedItem(row: RoundRecordRow, id: string, names: ReadonlyMap<string, string>) {
  const rec = roundRecordDto(row, names, row.updatedAt);
  const at = required(row.outcomeAt, 'outcome time of a feed round');
  const item: ActivityItem = {
    kind: 'round', id, at: at.toISOString(), date: row.date, round: row.round,
    outcome: required(row.outcome, 'outcome of a feed round'), by: rec.by, via: rec.via, skipReason: rec.skipReason,
  };
  return { id, at, item };
}

/** GET /patients/:id/activity: newest first, `limit` per page (FR-HIS-3). */
export async function activityPage(db: Db, access: PatientForUser, rawCursor: string | undefined, limit: number) {
  const before = decodeCursor(rawCursor);
  const pid = access.patient.id;
  const [rounds, audits] = await Promise.all([roundActivity(db, pid, before, limit + 1), auditActivity(db, pid, before, limit + 1)]);
  const userIds = [...rounds.map((r) => r.row.byUserId), ...audits.map((a) => a.row.actorId)].filter((x): x is string => !!x);
  const names = await userNames(db, [...new Set(userIds)]);
  const merged = [
    ...rounds.map(({ row, id }) => roundFeedItem(row, id, names)),
    ...audits.flatMap(({ row, id }) => {
      if (!isFeedAction(row.action)) return [];
      const item: ActivityItem = {
        kind: AUDIT_KIND[row.action], id, at: row.at.toISOString(), subject: subjectOf(row.details),
        by: row.actorId ? { type: 'user', id: row.actorId, name: names.get(row.actorId) ?? '' } : null,
      };
      return [{ id, at: row.at, item }];
    }),
  ].sort(byNewest);
  const page = merged.slice(0, limit);
  const last = page.at(-1);
  return { items: page.map((p) => p.item), nextCursor: merged.length > limit && last ? encodeCursor(last) : null };
}
