/** First patient for a new caregiver (FR-ONB-1, FR-ONB-2 consent). The full onboarding arrives in phase 5. */
import { useState, type FormEvent } from 'react';
import { CreatePatientBodySchema } from '@yajai/contract';
import { useCreatePatient } from '../api/hooks';
import { m } from '../messages';
import { toast } from '../ui/parts';

export function AddPatient() {
  const create = useCreatePatient();
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const body = CreatePatientBodySchema.safeParse({ displayName: name, consent });
  const t = m.addPatient;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!body.success || create.isPending) return;
    create.mutate(body.data, { onSuccess: (p) => toast(t.done(p.displayName)) });
  };

  return (
    <form className="card form" onSubmit={submit}>
      <h2>{t.title}</h2>
      <label className="field">
        <span>{t.name}</span>
        <input value={name} maxLength={60} placeholder={t.namePlaceholder} onChange={(e) => setName(e.target.value)} required />
      </label>
      <label className="checkrow">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required />
        <span className="small">{t.consent}</span>
      </label>
      {create.error && <p className="danger small" role="alert">{create.error.message}</p>}
      <button type="submit" className="btn primary block" disabled={!body.success || create.isPending}>
        {create.isPending ? m.common.loading : t.submit}
      </button>
    </form>
  );
}
