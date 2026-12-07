/** Frame for the tabs that show one patient at a time (meds, history, settings): picks the patient from the route. */
import { Fragment, type ReactNode } from 'react';
import type { Patient } from '@yajai/contract';
import { usePatients } from '../api/hooks';
import { m } from '../messages';
import { go, type PatientTab } from '../router';
import { LoadError, Loading, NotFound, PageHead } from './parts';

function PatientSwitch({ tab, patients, current }: { tab: PatientTab; patients: Patient[]; current: string }) {
  if (patients.length < 2) return null;
  return (
    <div className="seg" role="tablist" aria-label={m.patientSwitch}>
      {patients.map((p) => (
        <button key={p.id} type="button" role="tab" aria-selected={p.id === current} className={p.id === current ? 'on' : ''}
          onClick={() => go(`/${tab}/${p.id}`)}>
          {p.displayName}
        </button>
      ))}
    </div>
  );
}

interface Props {
  tab: PatientTab;
  patientId?: string;
  title: string;
  action?: (p: Patient) => ReactNode;
  children: (p: Patient) => ReactNode;
}

export function PatientScope({ tab, patientId, title, action, children }: Props) {
  const q = usePatients();
  if (q.isPending) return <div className="screen"><PageHead title={title} /><Loading /></div>;
  if (q.isError) return <div className="screen"><PageHead title={title} /><LoadError message={q.error.message} onRetry={() => void q.refetch()} /></div>;
  const patients = q.data;
  if (patients.length === 0) {
    return (
      <div className="screen">
        <PageHead title={title} />
        <p className="card muted">{m.scope.empty}</p>
        <button type="button" className="btn primary block" onClick={() => go('/')}>{m.common.backToOverview}</button>
      </div>
    );
  }
  const p = patientId ? patients.find((x) => x.id === patientId) : patients[0];
  if (!p) return <NotFound />;
  return (
    <div className="screen">
      <PageHead eyebrow={p.displayName} title={title} action={action?.(p)} />
      <PatientSwitch tab={tab} patients={patients} current={p.id} />
      <Fragment key={p.id}>{children(p)}</Fragment>
    </div>
  );
}
