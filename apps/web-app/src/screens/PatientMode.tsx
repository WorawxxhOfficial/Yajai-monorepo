/**
 * Patient mode (FR-P-1…4): bigger text, big buttons and no medication editing, for someone who is only a
 * patient (BRD Q35). P1 home, P2 "ถึงเวลากินยา", P3 "รอบนี้ปิดแล้ว".
 */
import { useEffect, useState } from 'react';
import type { DateKey, Medication, Patient, RoundKey, RoundView } from '@yajai/contract';
import { can, fmtTime, focusRound, minutesBetween, takeOpen } from '@yajai/domain';
import { ApiError } from '../api/client';
import { useLogout, useMe, useMedications, useRound, useRoundAction, useToday, type RoundAction } from '../api/hooks';
import { usePressKeys } from '../api/pressKey';
import { m } from '../messages';
import { go, type Route } from '../router';
import { LoadError, Loading, NotFound, toast } from '../ui/parts';

const t = m.patient;
const roundPath = (pid: string, r: { date: DateKey; round: RoundKey }) => `/round/${pid}/${r.date}/${r.round}`;

function MedList({ patientId, round }: { patientId: string; round: RoundKey }) {
  const q = useMedications(patientId);
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError message={q.error.message} onRetry={() => void q.refetch()} />;
  const meds = q.data.filter((x: Medication) => x.rounds.includes(round));
  return (
    <ul className="pm-meds">
      {meds.map((x) => (
        <li key={x.id}>
          <span className="strong">{x.name}{x.dose ? ` ${x.dose}` : ''}</span>
          <span className="muted">{t.pills(x.perDose)} · {m.labels.food[x.food]}</span>
        </li>
      ))}
    </ul>
  );
}

function Home({ p }: { p: Patient }) {
  const me = useMe();
  const q = useToday(p.id);
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError message={q.error.message} onRetry={() => void q.refetch()} />;
  const today = q.data;
  const now = new Date(today.serverTime);
  const next = focusRound(today.rounds);
  const d = today.device;
  return (
    <>
      <h1 className="pm-hello">{t.hello(me.data?.displayName ?? p.displayName)}</h1>
      <p className={d && !d.online ? 'danger' : 'muted'}>{d ? (d.online ? t.deviceOk(d.id) : t.deviceOffline(d.id)) : t.noDevice}</p>
      {today.stock && <p className="muted">{t.roundsLeft(today.stock.remainingRounds)}</p>}
      <section className="card pm-next">
        {next ? (
          <>
            <p className="eyebrow">{t.next}</p>
            <h2>{m.labels.round[next.round]} {fmtTime(new Date(next.start))}</h2>
            {next.state === 'upcoming' && <p className="muted">{t.inMinutes(Math.max(0, minutesBetween(now, new Date(next.start))))}</p>}
            <MedList patientId={p.id} round={next.round} />
            <button type="button" className="btn primary block pm-big" disabled={!takeOpen(next.state, new Date(next.start), now)}
              onClick={() => go(roundPath(p.id, next))}>
              {t.takeNow}
            </button>
            <p className="muted small center">{t.takeNowHint}</p>
          </>
        ) : <p className="strong">{t.noNext}</p>}
      </section>
    </>
  );
}

function OpenRound({ p, r }: { p: Patient; r: RoundView }) {
  const action = useRoundAction(p.id, r.date, r.round);
  const keyFor = usePressKeys();
  // the button state only; the server decides with its own clock (decideOutcome)
  const now = new Date();
  // a second snooze is a new press, so the count of earlier snoozes keeps its key distinct
  const press = (a: RoundAction, done: () => string) =>
    action.mutate({ action: a, key: keyFor({ ...a, snoozes: r.record?.snoozes.length ?? 0 }) }, { onSuccess: () => toast(done()) });
  const busy = action.isPending;
  const taken = action.isSuccess && action.variables.action.kind === 'take';
  return (
    <>
      <h1 className="pm-hello">{t.timeTitle(r.round)}</h1>
      <section className="card">
        <MedList patientId={p.id} round={r.round} />
      </section>
      {taken && <p className="ok-text strong center" role="status">{t.takeSent}</p>}
      {can(p.myRole, 'take') && (
        <button type="button" className="btn primary block pm-big" disabled={busy || !takeOpen(r.state, new Date(r.start), now)}
          onClick={() => press({ kind: 'take' }, () => t.takeSent)}>
          {busy ? t.taking : t.take}
        </button>
      )}
      {can(p.myRole, 'snooze_patient') && r.state === 'alerting' && (
        <button type="button" className="btn outline block" disabled={busy}
          onClick={() => press({ kind: 'snooze' }, () => t.snoozed(fmtTime(new Date(Date.now() + 10 * 60_000))))}>
          {t.snooze}
        </button>
      )}
      {action.error && <p className="danger center" role="alert">{action.error.message}</p>}
      <p className="muted center">{t.orButton}</p>
    </>
  );
}

function closedText(r: RoundView): string {
  const at = fmtTime(new Date(r.record?.outcomeAt ?? r.closeAt));
  if (r.state === 'missed') return t.closedMissed(at);
  if (r.state === 'skipped') return t.closedSkipped;
  return t.closedDone(at);
}

function ClosedRound({ p, r }: { p: Patient; r: RoundView }) {
  const today = useToday(p.id);
  const next = today.data ? focusRound(today.data.rounds) : null;
  return (
    <>
      <h1 className="pm-hello">{t.closedTitle}</h1>
      <section className={`card result ${r.state}`}>
        <p className="strong">{m.labels.round[r.round]} {fmtTime(new Date(r.start))}</p>
        <p>{closedText(r)}</p>
      </section>
      {next && <p className="strong">{t.nextAt(next.round, fmtTime(new Date(next.start)))}</p>}
      {r.state === 'missed' && <p className="muted">{t.caregiversTold}</p>}
      <button type="button" className="btn primary block pm-big" onClick={() => go('/')}>{t.home}</button>
    </>
  );
}

function Round({ p, date, round }: { p: Patient; date: DateKey; round: RoundKey }) {
  const q = useRound(p.id, date, round);
  if (q.isPending) return <Loading />;
  if (q.isError) {
    if (q.error instanceof ApiError && (q.error.code === 'NOT_FOUND' || q.error.code === 'VALIDATION_FAILED')) return <NotFound />;
    return <LoadError message={q.error.message} onRetry={() => void q.refetch()} />;
  }
  const r = q.data.round;
  const open = r.state === 'alerting' || r.state === 'upcoming';
  return open ? <OpenRound key={r.state} p={p} r={r} /> : <ClosedRound p={p} r={r} />;
}

export function PatientMode({ patients, route }: { patients: Patient[]; route: Route }) {
  const logout = useLogout();
  // FR-P-4: an 18 px base and 56 px buttons, set on <html> because sizes are in rem
  useEffect(() => {
    document.documentElement.classList.add('patient-mode');
    return () => document.documentElement.classList.remove('patient-mode');
  }, []);
  const [chosen, setChosen] = useState<string | null>(null);
  const inRoute = route.name === 'round' ? patients.find((x) => x.id === route.patientId) : undefined;
  const p = inRoute ?? patients.find((x) => x.id === chosen) ?? patients[0];
  if (!p) return <NotFound />;
  return (
    <main className="screen pm">
      <header className="pm-bar">
        <span className="strong">{m.nav.brand}</span>
        <button type="button" className="link" disabled={logout.isPending} onClick={() => logout.mutate()}>{m.nav.logout}</button>
      </header>
      {patients.length > 1 && route.name !== 'round' && (
        <div className="seg" role="tablist" aria-label={t.choose}>
          {patients.map((x) => (
            <button key={x.id} type="button" role="tab" aria-selected={x.id === p.id} className={x.id === p.id ? 'on' : ''}
              onClick={() => setChosen(x.id)}>
              {x.displayName}
            </button>
          ))}
        </div>
      )}
      {route.name === 'round' && inRoute ? <Round p={p} date={route.date} round={route.round} /> : <Home p={p} />}
    </main>
  );
}
