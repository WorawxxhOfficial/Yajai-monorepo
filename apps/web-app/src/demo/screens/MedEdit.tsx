import { useState } from 'react';
import { FOOD_LABEL, ROUND_KEYS, type FoodTiming, type RoundKey } from '@yajai/contract';
import { m } from '../../messages';
import { back } from '../../router';
import { Icon } from '../../ui/Icon';
import { TopBar, toast } from '../../ui/parts';
import { useStore } from '../store';
import type { Medication } from '../types';

export function MedEdit({ id }: { id?: string }) {
  const s = useStore();
  const pid = s.data.activePatientId;
  const existing = id ? s.data.meds.find((x) => x.id === id) : undefined;
  const [med, setMed] = useState<Medication>(existing ?? {
    id: `m-${Date.now().toString(36)}`, patientId: pid, name: '', dose: '', perDose: 1, rounds: ['morning'], food: 'after', note: '',
  });
  const p = s.patient(med.patientId);
  const set = <K extends keyof Medication>(k: K, v: Medication[K]) => setMed((x) => ({ ...x, [k]: v }));
  const toggleRound = (r: RoundKey) =>
    set('rounds', med.rounds.includes(r) ? med.rounds.filter((x) => x !== r) : ROUND_KEYS.filter((x) => x === r || med.rounds.includes(x)));
  const valid = med.name.trim() !== '' && med.rounds.length > 0 && med.perDose > 0;
  const t = m.medEdit;

  return (
    <div className="screen">
      <TopBar title={existing ? t.edit : t.add} sub={p.name} />
      <form className="card form" onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        s.saveMed({ ...med, name: med.name.trim() });
        toast(existing ? t.saved : t.added(med.name.trim()));
        back('/meds');
      }}>
        <label>{t.name}<input value={med.name} onChange={(e) => set('name', e.target.value)} placeholder={t.namePlaceholder} required /></label>
        <label>{t.dose}<input value={med.dose ?? ''} onChange={(e) => set('dose', e.target.value)} placeholder={t.dosePlaceholder} /></label>

        <div className="field">
          <span>{t.perDose}</span>
          <div className="stepper">
            <button type="button" aria-label={t.less} onClick={() => set('perDose', Math.max(1, med.perDose - 1))}><Icon name="minus" size={18} /></button>
            <output>{med.perDose}</output>
            <button type="button" aria-label={t.more} onClick={() => set('perDose', Math.min(4, med.perDose + 1))}><Icon name="plus" size={18} /></button>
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

        <label>{t.note}<input value={med.note ?? ''} onChange={(e) => set('note', e.target.value)} placeholder={t.notePlaceholder} /></label>

        <button type="submit" className="btn primary block" disabled={!valid}>{m.common.save}</button>
        {existing && (
          <button type="button" className="btn danger-outline block" onClick={() => {
            if (!window.confirm(t.deleteConfirm(existing.name))) return;
            s.deleteMed(existing.id); toast(t.deleted); back('/meds');
          }}>{t.delete}</button>
        )}
      </form>
    </div>
  );
}
