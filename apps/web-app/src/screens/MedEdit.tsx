/** Add or edit one medication (FR-MED-1, FR-MED-3 slot limits, FR-MED-4 edits start from the next round). */
import { useState } from 'react';
import {
  FOOD_LABEL, PER_DOSE_MAX, PER_DOSE_MIN, ROUND_KEYS, SlotOverfilledDetailsSchema, type FoodTiming, type Medication, type MedicationBody,
  type Patient, type RoundKey,
} from '@yajai/contract';
import { ApiError } from '../api/client';
import { useDeleteMedication, useMedications, usePatients, useSaveMedication } from '../api/hooks';
import { usePressKeys } from '../api/pressKey';
import { m } from '../messages';
import { back } from '../router';
import { Icon } from '../ui/Icon';
import { LoadError, Loading, NotFound, TopBar, toast } from '../ui/parts';

const t = m.medEdit;
const roundNames = (rounds: readonly RoundKey[]) => rounds.map((r) => m.labels.round[r]).join(t.roundsJoin);

const blank: MedicationBody = { name: '', dose: '', perDose: 1, rounds: ['morning'], food: 'after', note: '' };
const bodyOf = (x: Medication): MedicationBody => ({ name: x.name, dose: x.dose, perDose: x.perDose, rounds: x.rounds, food: x.food, note: x.note });

/** Trim, drop empty optional text, and keep rounds in day order. */
const clean = (b: MedicationBody): MedicationBody => ({
  ...b, name: b.name.trim(), dose: b.dose?.trim() || null, note: b.note?.trim() || null,
  rounds: ROUND_KEYS.filter((r) => b.rounds.includes(r)),
});

function errorText(err: Error | null): string | null {
  if (!err) return null;
  if (err instanceof ApiError && err.code === 'SLOT_OVERFILLED') {
    const d = SlotOverfilledDetailsSchema.safeParse(err.details);
    if (d.success) return t.overfilled(roundNames(d.data.rounds));
  }
  return err.message;
}

function Form({ p, existing }: { p: Patient; existing: Medication | null }) {
  const [med, setMed] = useState<MedicationBody>(existing ? bodyOf(existing) : blank);
  const save = useSaveMedication(p.id, existing?.id ?? null);
  const del = useDeleteMedication(p.id);
  const keyFor = usePressKeys();
  const set = <K extends keyof MedicationBody>(k: K, v: MedicationBody[K]) => setMed((x) => ({ ...x, [k]: v }));
  const toggleRound = (r: RoundKey) => set('rounds', med.rounds.includes(r) ? med.rounds.filter((x) => x !== r) : [...med.rounds, r]);
  const valid = med.name.trim() !== '' && med.rounds.length > 0;
  const busy = save.isPending || del.isPending;

  const submit = () => {
    const body = clean(med);
    save.mutate({ body, key: keyFor({ save: body }) }, {
      onSuccess: (res) => {
        toast(res.crowdedRounds.length > 0 ? t.crowded(roundNames(res.crowdedRounds)) : existing ? t.saved : t.added(body.name));
        back(`/meds/${p.id}`);
      },
    });
  };
  const remove = (x: Medication) => {
    if (!window.confirm(t.deleteConfirm(x.name))) return;
    del.mutate({ medId: x.id, key: keyFor({ delete: x.id }) }, { onSuccess: () => { toast(t.deleted); back(`/meds/${p.id}`); } });
  };

  return (
    <form className="card form" onSubmit={(e) => { e.preventDefault(); if (valid && !busy) submit(); }}>
      <label>{t.name}<input value={med.name} maxLength={80} onChange={(e) => set('name', e.target.value)} placeholder={t.namePlaceholder} required /></label>
      <label>{t.dose}<input value={med.dose ?? ''} maxLength={40} onChange={(e) => set('dose', e.target.value)} placeholder={t.dosePlaceholder} /></label>

      <div className="field">
        <span>{t.perDose}</span>
        <div className="stepper">
          <button type="button" aria-label={t.less} onClick={() => set('perDose', Math.max(PER_DOSE_MIN, med.perDose - 1))}><Icon name="minus" size={18} /></button>
          <output>{med.perDose}</output>
          <button type="button" aria-label={t.more} onClick={() => set('perDose', Math.min(PER_DOSE_MAX, med.perDose + 1))}><Icon name="plus" size={18} /></button>
        </div>
      </div>

      <div className="field">
        <span>{t.rounds}</span>
        <div className="grid4">
          {ROUND_KEYS.map((r) => (
            <button key={r} type="button" className={`toggle ${med.rounds.includes(r) ? 'on' : ''}`} aria-pressed={med.rounds.includes(r)} onClick={() => toggleRound(r)}>
              {m.labels.round[r]}<small>{p.schedule[r]}</small>
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <span>{t.food}</span>
        <div className="grid3">
          {(Object.keys(FOOD_LABEL) as FoodTiming[]).map((f) => (
            <button key={f} type="button" className={`toggle ${med.food === f ? 'on' : ''}`} aria-pressed={med.food === f} onClick={() => set('food', f)}>{m.labels.food[f]}</button>
          ))}
        </div>
      </div>

      <label>{t.note}<input value={med.note ?? ''} maxLength={200} onChange={(e) => set('note', e.target.value)} placeholder={t.notePlaceholder} /></label>
      {existing && <p className="muted small">{t.startsNext}</p>}
      {(save.error || del.error) && <p className="danger small" role="alert">{errorText(save.error ?? del.error)}</p>}

      <button type="submit" className="btn primary block" disabled={!valid || busy}>{save.isPending ? m.roundDetail.sending : m.common.save}</button>
      {existing && <button type="button" className="btn danger-outline block" disabled={busy} onClick={() => remove(existing)}>{t.delete}</button>}
    </form>
  );
}

export function MedEdit({ patientId, id }: { patientId: string; id?: string }) {
  const patients = usePatients();
  const meds = useMedications(patientId);
  const title = id ? t.edit : t.add;
  if (patients.isPending || meds.isPending) return <div className="screen"><TopBar title={title} /><Loading /></div>;
  if (patients.isError || meds.isError) {
    const err = patients.error ?? meds.error;
    if (err instanceof ApiError && err.code === 'NOT_FOUND') return <NotFound />;
    return <div className="screen"><TopBar title={title} /><LoadError message={err?.message ?? m.common.unexpected} onRetry={() => { void patients.refetch(); void meds.refetch(); }} /></div>;
  }
  const p = patients.data.find((x) => x.id === patientId);
  const existing = id ? meds.data.find((x) => x.id === id) : null;
  if (!p || existing === undefined) return <NotFound />;
  return (
    <div className="screen">
      <TopBar title={title} sub={p.displayName} />
      <Form p={p} existing={existing} />
    </div>
  );
}
