/** Segmented switch between patients for the demo per-patient tabs. */
import { m } from '../messages';
import { demoActions, useStore } from './store';

export function PatientSwitch() {
  const s = useStore();
  if (s.data.patients.length < 2) return null;
  return (
    <div className="seg" role="tablist" aria-label={m.patientSwitch}>
      {s.data.patients.map((p) => (
        <button key={p.id} type="button" role="tab" aria-selected={s.data.activePatientId === p.id}
          className={s.data.activePatientId === p.id ? 'on' : ''} onClick={() => demoActions.setActivePatient(p.id)}>
          {p.name}
        </button>
      ))}
    </div>
  );
}
