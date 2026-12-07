/** Medication list of one patient, filterable by round (FR-MED-1). The tray view arrives with the device in phase 3. */
import { useState } from 'react';
import { ROUND_KEYS, type Patient, type RoundKey } from '@yajai/contract';
import { can, medsForRound } from '@yajai/domain';
import { useMedications } from '../api/hooks';
import { m } from '../messages';
import { go } from '../router';
import { Icon } from '../ui/Icon';
import { PatientScope } from '../ui/PatientScope';
import { LoadError, Loading } from '../ui/parts';

function MedList({ p }: { p: Patient }) {
  const q = useMedications(p.id);
  const [filter, setFilter] = useState<RoundKey | 'all'>('all');
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError message={q.error.message} onRetry={() => void q.refetch()} />;
  const meds = q.data;
  const shown = filter === 'all' ? meds : medsForRound(meds, filter);
  const editable = can(p.myRole, 'edit_meds');

  if (meds.length === 0) return <p className="card muted center">{m.meds.empty}</p>;
  return (
    <>
      <div className="chiprow scroll">
        <button type="button" className={`chip ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>{m.meds.all(meds.length)}</button>
        {ROUND_KEYS.map((r) => (
          <button key={r} type="button" className={`chip ${filter === r ? 'on' : ''}`} onClick={() => setFilter(r)}>
            {m.labels.round[r]} {medsForRound(meds, r).length}
          </button>
        ))}
      </div>
      {shown.map((x, i) => (
        <button key={x.id} type="button" className="card medcard" disabled={!editable} onClick={() => go(`/meds/${p.id}/edit/${x.id}`)}>
          <span className={`medicon c${i % 4}`}><Icon name="pill" size={20} /></span>
          <span className="grow left">
            <span className="strong block">{x.name}{x.dose ? ` ${x.dose}` : ''}</span>
            <span className="muted small block">{m.meds.perDose(x.perDose, m.labels.food[x.food], x.note ?? undefined)}</span>
            <span className="tags">{x.rounds.map((r) => <span key={r} className="tag">{m.labels.round[r]}</span>)}</span>
          </span>
          {editable && <Icon name="chevron" size={18} className="muted" />}
        </button>
      ))}
      {shown.length === 0 && <p className="muted center">{m.meds.emptyRound}</p>}
      {!editable && <p className="muted small center">{m.meds.readOnly}</p>}
    </>
  );
}

export function Meds({ patientId }: { patientId?: string }) {
  return (
    <PatientScope tab="meds" patientId={patientId} title={m.meds.title}
      action={(p) => can(p.myRole, 'edit_meds') && (
        <button type="button" className="btn primary sm" onClick={() => go(`/meds/${p.id}/new`)}><Icon name="plus" size={18} /> {m.meds.add}</button>
      )}>
      {(p) => <MedList p={p} />}
    </PatientScope>
  );
}
