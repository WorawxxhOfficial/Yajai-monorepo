/**
 * The refill wizard (FR-REF-1, FR-REF-2): the device turns to each slot in order; once it reports the slot
 * reached, the caregiver drops in the pills shown and goes on. The server decides every step.
 */
import { useState } from 'react';
import type { Patient, RefillSession, RefillStep } from '@yajai/contract';
import { can, weekday } from '@yajai/domain';
import { ApiError } from '../api/client';
import { usePatients, useRefill, useRefillStep } from '../api/hooks';
import { usePressKeys } from '../api/pressKey';
import { m } from '../messages';
import { go } from '../router';
import { Icon } from '../ui/Icon';
import { LoadError, Loading, NotFound, TopBar, toast } from '../ui/parts';

const t = m.refill;

const noMeds = (e: Error | null) => e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details.reason === 'no_meds';

function Intro({ p, onStart, busy, error }: { p: Patient; onStart: () => void; busy: boolean; error: Error | null }) {
  const offline = p.device !== null && !p.device.online;
  return (
    <>
      <section className="card">
        <p className="strong">{t.intro}</p>
        <ol className="steps">{t.steps.map((x) => <li key={x}>{x}</li>)}</ol>
      </section>
      {!p.device && (
        <section className="card">
          <p>{t.noDevice}</p>
          <button type="button" className="btn primary block" onClick={() => go('/pair')}>{t.pairNow}</button>
        </section>
      )}
      {offline && <p className="card danger" role="alert">{t.offline}</p>}
      {error && !noMeds(error) && <p className="danger small" role="alert">{error.message}</p>}
      {noMeds(error) && (
        <p className="muted center small">{t.noMeds} <button type="button" className="link" onClick={() => go(`/meds/${p.id}/new`)}>{t.addMed}</button></p>
      )}
      {p.device && <button type="button" className="btn primary block" disabled={busy || offline} onClick={onStart}>{t.start}</button>}
    </>
  );
}

function Slot({ s, press, busy, error }: { s: RefillSession; press: (step: RefillStep) => void; busy: boolean; error: Error | null }) {
  const pills = s.meds.reduce((n, x) => n + x.perDose, 0);
  const last = s.index === s.plan.length - 1;
  return (
    <>
      <div className="progress" role="progressbar" aria-label={t.progress(s.index + 1, s.plan.length)}
        aria-valuemin={1} aria-valuemax={s.plan.length} aria-valuenow={s.index + 1}><span style={{ width: `${((s.index + 1) / s.plan.length) * 100}%` }} /></div>
      <p className="muted small center">{s.index + 1} / {s.plan.length}</p>
      <section className="card dish">
        <p className="dish-num">{s.slot}</p>
        <p className="strong center">{t.put(pills)}</p>
        <p className={`small center ${s.deviceReady ? 'ok-text' : 'muted'}`} role="status">{s.deviceReady ? t.ready : t.waiting(s.slot)}</p>
      </section>
      <section className="card">
        {s.meds.map((x) => (
          <div key={x.name} className="row between line">
            <span><Icon name="pill" size={16} /> {x.name}</span>
            <span className="strong">× {x.perDose}</span>
          </div>
        ))}
      </section>
      {!s.deviceOnline && <p className="card danger" role="alert">{t.offline}</p>}
      {error && <p className="danger small" role="alert">{error.message}</p>}
      <button type="button" className="btn primary block" disabled={busy || !s.deviceReady} onClick={() => press(last ? 'finish' : 'next')}>
        {last ? t.finish : t.next}
      </button>
      {s.index > 0 && <button type="button" className="btn outline block" disabled={busy} onClick={() => press('back')}>{t.back}</button>}
      <button type="button" className="link danger" disabled={busy} onClick={() => { if (window.confirm(t.cancelConfirm)) press('cancel'); }}>{t.cancel}</button>
    </>
  );
}

function Wizard({ p }: { p: Patient }) {
  const q = useRefill(p.id);
  const step = useRefillStep(p.id);
  const keyFor = usePressKeys();
  // a press is "this step after this many done steps": a retry reuses its key, the next press gets a new one
  const [done, setDone] = useState(0);
  const total = q.data?.plan.length ?? 0;
  const press = (s: RefillStep) => step.mutate({ step: s, key: keyFor({ step: s, done }) }, {
    onSuccess: () => {
      setDone((n) => n + 1);
      if (s === 'finish') { toast(t.done(total)); go(`/meds/${p.id}`); }
      if (s === 'cancel') { toast(t.cancelled); go(`/meds/${p.id}`); }
    },
  });
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError message={q.error.message} onRetry={() => void q.refetch()} />;
  const s = q.data;
  return (
    <div className="screen">
      <TopBar title={s ? t.slotTitle(s.slot) : t.title} sub={s ? t.slotSub(m.labels.weekdayLong[weekday(s.date)], s.round) : p.displayName}
        onBack={() => go(`/meds/${p.id}`)} />
      {s ? <Slot s={s} press={press} busy={step.isPending} error={step.error} />
        : <Intro p={p} onStart={() => press('start')} busy={step.isPending} error={step.error} />}
    </div>
  );
}

export function Refill({ patientId }: { patientId?: string }) {
  const q = usePatients();
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError message={q.error.message} onRetry={() => void q.refetch()} />;
  const p = patientId ? q.data.find((x) => x.id === patientId) : q.data[0];
  if (!p) return <NotFound />;
  if (!can(p.myRole, 'refill')) return <div className="screen"><TopBar title={t.title} /><p className="card muted">{t.readOnly}</p></div>;
  return <Wizard key={p.id} p={p} />;
}
