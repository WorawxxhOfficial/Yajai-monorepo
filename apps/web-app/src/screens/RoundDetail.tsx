/** D2 round detail: the real alert timeline and the caregiver's actions for one round (FR-D2). */
import { useState } from 'react';
import { RoundClosedDetailsSchema, SkipReasonSchema, type DateKey, type Patient, type RoundKey, type RoundView, type SkipReason } from '@yajai/contract';
import { can, dateKey, fmtTime, weekday } from '@yajai/domain';
import { ApiError } from '../api/client';
import { useMe, useRound, useRoundAction, type RoundAction } from '../api/hooks';
import { usePressKeys } from '../api/pressKey';
import { m } from '../messages';
import { back } from '../router';
import { Icon } from '../ui/Icon';
import { LoadError, Loading, NotFound, TopBar, toast } from '../ui/parts';

type Step = RoundView['steps'][number];
const t = m.roundDetail;

function stepText(step: Step, p: Patient, claimed: boolean): string {
  const group = p.lineGroupName ?? t.defaultGroup;
  switch (step.kind) {
    case 'device': return t.step.device(p.displayName);
    case 'repeat': return t.step.repeat(p.displayName);
    case 'caregiver': return t.step.caregiver;
    case 'group':
      if (step.suppressed) return t.step.groupNight(group);
      return step.fired ? t.step.groupFired(group, claimed) : t.step.group(group);
    case 'final': return t.step.final;
    case 'close': return t.step.close;
  }
}

function Timeline({ p, r }: { p: Patient; r: RoundView }) {
  const open = r.state === 'alerting' || r.state === 'upcoming';
  const lastFired = r.steps.filter((s) => s.fired).at(-1);
  const snoozed = r.snoozedUntil && r.state === 'alerting' ? r.snoozedUntil : null;
  return (
    <section className="card">
      <ol className="timeline">
        {r.steps.map((st) => {
          const current = r.state === 'alerting' && st === lastFired;
          const cls = st.suppressed ? 'skip' : current ? 'current' : st.fired && open ? 'done' : !open ? 'past' : 'todo';
          return (
            <li key={st.kind} className={cls}>
              <span className="t-time">{st.time}</span>
              <span className="t-dot" aria-hidden="true" />
              <span className="t-text">
                {stepText(st, p, r.record?.claim?.active ?? false)}
                {st.notifications.map((n, i) => (
                  // one person can have several browsers, so the position keeps keys unique
                  <span key={`${i}-${n.channel}`} className={`block small ${n.status === 'failed' ? 'danger' : 'muted'}`}>
                    {t.sent(n.channel, n.recipientName, n.status)}
                  </span>
                ))}
              </span>
            </li>
          );
        })}
      </ol>
      {snoozed && <p className="small note-inline"><Icon name="clock" size={16} /> {t.snoozedUntil(fmtTime(new Date(snoozed)))}</p>}
    </section>
  );
}

/** FR-D2-5: someone else closed the round first; the 409 carries who and when. */
function conflictText(err: unknown): string | null {
  if (!(err instanceof ApiError) || err.code !== 'ROUND_ALREADY_CLOSED') return null;
  const details = RoundClosedDetailsSchema.safeParse(err.details);
  const rec = details.success ? details.data.record : null;
  if (!rec?.outcomeAt) return err.message;
  return t.closedByOther(rec.by?.name ?? m.common.system, fmtTime(new Date(rec.outcomeAt)));
}

function Result({ r }: { r: RoundView }) {
  if (r.state === 'alerting' || r.state === 'upcoming') return null;
  const rec = r.record;
  const time = fmtTime(new Date(rec?.outcomeAt ?? r.closeAt));
  return (
    <section className={`card result ${r.state}`}>
      <p className="strong">{m.labels.outcome[r.state]}</p>
      <p className="muted small">
        {r.state === 'missed' || !rec?.by ? t.resultMissed(time) : t.resultBy(time, rec.by.name)}
        {rec?.via && m.via[rec.via] ? ` · ${m.via[rec.via]}` : ''}
        {rec?.skipReason ? t.resultReason(m.labels.skipReason[rec.skipReason]) : ''}
      </p>
    </section>
  );
}

function SkipChoice({ busy, onSkip }: { busy: boolean; onSkip: (reason: SkipReason) => void }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className="btn outline" disabled={busy} onClick={() => setOpen(true)}>{t.skip}</button>;
  return (
    <section className="card">
      <p className="strong">{t.skipTitle}</p>
      <div className="chiprow">
        {SkipReasonSchema.options.map((r) => (
          <button key={r} type="button" className="chip" disabled={busy} onClick={() => onSkip(r)}>{m.labels.skipReason[r]}</button>
        ))}
      </div>
      <p className="muted small">{t.skipNote}</p>
    </section>
  );
}

function Actions({ p, r, date, round }: { p: Patient; r: RoundView; date: DateKey; round: RoundKey }) {
  const action = useRoundAction(p.id, date, round);
  const me = useMe();
  const keyFor = usePressKeys();
  const backfill = r.state === 'missed';
  if (r.state !== 'alerting' && !backfill) return null;
  if (!can(p.myRole, backfill ? 'backfill' : 'confirm')) return null;

  // a snooze changes nothing visible in the key, so the count of earlier snoozes keeps a second snooze distinct
  const press = (a: RoundAction, done: string, leave: boolean) => action.mutate(
    { action: a, key: keyFor({ ...a, snoozes: r.record?.snoozes.length ?? 0 }) },
    { onSuccess: () => { toast(done); if (leave) back('/'); } },
  );
  const busy = action.isPending;
  const canSnooze = can(p.myRole, 'snooze_caregiver') || can(p.myRole, 'snooze_patient');
  const conflict = conflictText(action.error);

  return (
    <>
      {backfill ? (
        <button type="button" className="btn outline block" disabled={busy} onClick={() => press({ kind: 'confirm' }, t.backfillDone, true)}>
          {busy ? t.sending : t.backfill}
        </button>
      ) : (
        <>
          <button type="button" className="bigaction" disabled={busy} onClick={() => press({ kind: 'confirm' }, t.confirmDone(round), true)}>
            <strong>{busy ? t.sending : t.confirm}</strong>
            {me.data && <span>{t.confirmSub(me.data.displayName)}</span>}
          </button>
          <div className="grid2">
            {canSnooze && <button type="button" className="btn outline" disabled={busy} onClick={() => press({ kind: 'snooze' }, t.snoozeDone, false)}>{t.snooze}</button>}
            {can(p.myRole, 'skip') && (
              <SkipChoice busy={busy} onSkip={(reason) => press({ kind: 'skip', reason }, t.skipDone(round, m.labels.skipReason[reason]), true)} />
            )}
          </div>
        </>
      )}
      {action.error && <p className="danger small center" role="alert">{conflict ?? action.error.message}</p>}
    </>
  );
}

export function RoundDetail({ patientId, date, round }: { patientId: string; date: DateKey; round: RoundKey }) {
  const q = useRound(patientId, date, round);
  if (q.isPending) return <div className="screen"><TopBar title={m.labels.round[round]} /><Loading /></div>;
  if (q.isError) {
    if (q.error instanceof ApiError && (q.error.code === 'NOT_FOUND' || q.error.code === 'VALIDATION_FAILED')) return <NotFound />;
    return <div className="screen"><TopBar title={m.labels.round[round]} /><LoadError message={q.error.message} onRetry={() => void q.refetch()} /></div>;
  }
  const { patient: p, round: r } = q.data;
  // display only: name the weekday when the round is not from the viewer's today
  const day = date === dateKey(new Date()) ? null : m.labels.weekdayLong[weekday(date)];

  return (
    <div className="screen">
      <TopBar title={t.title(p.displayName, round)} sub={t.sub(day, fmtTime(new Date(r.start)), r.pills, r.slot)} />
      <Timeline p={p} r={r} />
      <Actions key={r.state} p={p} r={r} date={date} round={round} />
      {r.state === 'alerting' && p.phone && (
        <a className="btn outline block" href={`tel:${p.phone.replace(/[^0-9+]/g, '')}`}><Icon name="phone" size={18} /> {m.common.call}</a>
      )}
      <Result r={r} />
      {r.state === 'alerting' && <p className="muted small center">{t.autoCloseNote(fmtTime(new Date(r.closeAt)))}</p>}
      {r.state === 'upcoming' && <p className="muted small center">{t.upcomingNote(fmtTime(new Date(r.start)))}</p>}
    </div>
  );
}
