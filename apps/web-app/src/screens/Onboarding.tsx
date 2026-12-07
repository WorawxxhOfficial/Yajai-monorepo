/**
 * Onboarding (FR-ONB-1…4): 1) who takes the medicine and their details, with consent; 2) pair the device;
 * 3) connect LINE. Steps 2 and 3 can be skipped and done later in settings.
 */
import { useState, type FormEvent } from 'react';
import { CreatePatientBodySchema, DEFAULT_SCHEDULE, ROUND_KEYS, type Patient, type Schedule } from '@yajai/contract';
import { validateSchedule } from '@yajai/domain';
import { useCreatePatient } from '../api/hooks';
import { m } from '../messages';
import { go } from '../router';
import { toast } from '../ui/parts';
import { LineLinks } from './Connections';
import { PairForm } from './Pair';

const t = m.addPatient;

/** Empty optional fields are left out rather than sent as "". */
const optional = (v: string) => (v.trim() === '' ? undefined : v.trim());

function Details({ onCreated }: { onCreated: (p: Patient) => void }) {
  const create = useCreatePatient();
  const [self, setSelf] = useState<boolean | null>(null);
  const [name, setName] = useState('');
  const [age, setAge] = useState('');
  const [phone, setPhone] = useState('');
  const [healthNote, setHealthNote] = useState('');
  const [schedule, setSchedule] = useState<Schedule>(DEFAULT_SCHEDULE);
  const [consent, setConsent] = useState(false);
  const timesBad = validateSchedule(schedule).length > 0;
  const body = CreatePatientBodySchema.safeParse({
    displayName: name, age: age === '' ? undefined : Number(age), phone: optional(phone), healthNote: optional(healthNote),
    schedule, consent, self: self ?? false,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!body.success || self === null || create.isPending) return;
    create.mutate(body.data, { onSuccess: (p) => { toast(t.done(p.displayName)); onCreated(p); } });
  };

  return (
    <form className="card form" onSubmit={submit}>
      <p className="eyebrow">{t.steps(1)}</p>
      <h2>{t.who}</h2>
      <div className="grid2">
        {([true, false] as const).map((v) => (
          <button key={String(v)} type="button" className={`toggle ${self === v ? 'on' : ''}`} aria-pressed={self === v} onClick={() => setSelf(v)}>
            <span className="strong">{v ? t.self : t.other}</span>
            <small className="muted">{v ? t.selfHint : t.otherHint}</small>
          </button>
        ))}
      </div>
      {self !== null && (
        <>
          <label className="field">
            <span>{t.name}</span>
            <input value={name} maxLength={60} placeholder={self ? t.selfNamePlaceholder : t.namePlaceholder} onChange={(e) => setName(e.target.value)} required />
          </label>
          <div className="grid2">
            <label className="field">
              <span>{t.age}</span>
              <input type="number" inputMode="numeric" min={0} max={130} value={age} onChange={(e) => setAge(e.target.value)} />
            </label>
            <label className="field">
              <span>{t.phone}</span>
              <input type="tel" maxLength={20} value={phone} autoComplete="tel" onChange={(e) => setPhone(e.target.value)} />
            </label>
          </div>
          <label className="field">
            <span>{t.healthNote}</span>
            <textarea rows={2} maxLength={1000} value={healthNote} onChange={(e) => setHealthNote(e.target.value)} />
            <small className="muted">{t.healthNoteHint}</small>
          </label>
          <div className="field">
            <span>{t.times}</span>
            <div className="grid4 times">
              {ROUND_KEYS.map((r) => (
                <label key={r}>
                  <small className="muted">{m.labels.round[r]}</small>
                  <input type="time" value={schedule[r]} required onChange={(e) => setSchedule((s) => ({ ...s, [r]: e.target.value }))} />
                </label>
              ))}
            </div>
            <small className={timesBad ? 'danger' : 'muted'}>{t.timesHint}</small>
          </div>
          <label className="checkrow">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required />
            <span className="small">{t.consent}</span>
          </label>
        </>
      )}
      {create.error && <p className="danger small" role="alert">{create.error.message}</p>}
      <button type="submit" className="btn primary block" disabled={self === null || !body.success || timesBad || create.isPending}>
        {create.isPending ? m.common.loading : t.submit}
      </button>
    </form>
  );
}

type Step = { n: 1 } | { n: 2 | 3; patient: Patient };

export function Onboarding() {
  const [step, setStep] = useState<Step>({ n: 1 });
  if (step.n === 1) return <Details onCreated={(patient) => setStep({ n: 2, patient })} />;
  const { patient } = step;
  if (step.n === 2) {
    return (
      <>
        <section className="card">
          <p className="eyebrow">{t.steps(2)}</p>
          <h2>{t.pairTitle}</h2>
          <p className="muted small">{t.pairBody}</p>
        </section>
        <PairForm patients={[patient]} deviceId="" code="" onDone={() => setStep({ n: 3, patient })} />
        <button type="button" className="btn outline block" onClick={() => setStep({ n: 3, patient })}>{t.skip}</button>
      </>
    );
  }
  return (
    <>
      <section className="card">
        <p className="eyebrow">{t.steps(3)}</p>
        <h2>{t.lineTitle}</h2>
        <p className="muted small">{t.lineBody}</p>
      </section>
      <LineLinks p={patient} />
      <button type="button" className="btn primary block" onClick={() => go('/')}>{t.finish}</button>
    </>
  );
}
