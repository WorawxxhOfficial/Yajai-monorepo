import { useState } from 'react';
import { medsForRound, refillPlan, slotInfo, weekday } from '@yajai/domain';
import { m } from '../../messages';
import { go } from '../../router';
import { Icon } from '../../ui/Icon';
import { TopBar, toast } from '../../ui/parts';
import { demoActions, useStore } from '../store';

/** Refill wizard: the device turns to each slot in order; the caregiver drops in the pills shown and presses next. */
export function Refill({ patientId }: { patientId?: string }) {
  const s = useStore();
  const pid = patientId ?? s.data.activePatientId;
  const p = s.patient(pid);
  const meds = s.medsOf(pid);
  const plan = refillPlan(meds);
  const [step, setStep] = useState(-1); // -1 = intro
  const startDate = s.data.seedDate;
  const t = m.refill;

  if (step === -1) {
    return (
      <div className="screen">
        <TopBar title={t.title} sub={p.name} />
        <section className="card">
          <p className="strong">{t.intro}</p>
          <ol className="steps">{t.steps.map((x) => <li key={x}>{x}</li>)}</ol>
          <p className="muted small">{t.summary(plan.length, m.labels.weekdayLong[weekday(startDate)])}</p>
        </section>
        <button type="button" className="btn primary block" disabled={plan.length === 0} onClick={() => setStep(0)}>{t.start}</button>
        {plan.length === 0 && <p className="muted center small">{t.noMeds} <button type="button" className="link" onClick={() => go(`/meds/${pid}/new`)}>{t.addMed}</button></p>}
      </div>
    );
  }

  const slot = plan[step];
  const info = slotInfo(slot, startDate);
  const inSlot = medsForRound(meds, info.round);
  const pills = inSlot.reduce((n, x) => n + x.perDose, 0);
  const last = step === plan.length - 1;

  return (
    <div className="screen">
      <TopBar title={t.slotTitle(slot)} sub={t.slotSub(m.labels.weekdayLong[weekday(info.date)], info.round)} onBack={() => setStep(step - 1)} />
      <div className="progress" aria-label={t.progress(step + 1, plan.length)}><span style={{ width: `${((step + 1) / plan.length) * 100}%` }} /></div>
      <p className="muted small center">{step + 1} / {plan.length}</p>

      <section className="card dish">
        <p className="dish-num">{slot}</p>
        <p className="strong center">{t.put(pills)}</p>
      </section>

      <section className="card">
        {inSlot.map((x) => (
          <div key={x.id} className="row between line">
            <span><Icon name="pill" size={16} /> {x.name}{x.dose ? ` ${x.dose}` : ''}</span>
            <span className="strong">× {x.perDose}</span>
          </div>
        ))}
      </section>

      <button type="button" className="btn primary block" onClick={() => {
        if (last) {
          demoActions.finishRefill(pid);
          toast(t.done(plan.length));
          go(`/meds/${pid}`);
        } else setStep(step + 1);
      }}>
        {last ? t.finish : t.next}
      </button>
    </div>
  );
}
