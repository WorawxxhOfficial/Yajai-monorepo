import { useState } from 'react';
import { ROUND_KEYS, type RoundKey } from '@yajai/contract';
import { medsForRound, refillPlan, slotInfo, slotStates, weekday } from '@yajai/domain';
import { m } from '../../messages';
import { go } from '../../router';
import { Icon } from '../../ui/Icon';
import { PageHead } from '../../ui/parts';
import { PatientSwitch } from '../PatientSwitch';
import { useStore } from '../store';

export function Meds() {
  const s = useStore();
  const pid = s.data.activePatientId;
  const p = s.patient(pid);
  const meds = s.medsOf(pid);
  const refill = s.refill(pid);
  const states = slotStates(refillPlan(meds), refill.nextSlot);
  const [filter, setFilter] = useState<RoundKey | 'all'>('all');
  const shown = filter === 'all' ? meds : medsForRound(meds, filter);
  const hide = s.data.settings[pid].hideDrugNames;

  return (
    <div className="screen">
      <PageHead eyebrow={p.name} title={m.meds.title}
        action={<button type="button" className="btn primary sm" onClick={() => go('/meds/new')}><Icon name="plus" size={18} /> {m.meds.add}</button>} />
      <PatientSwitch />

      <section className="card">
        <div className="row between">
          <p className="strong">{m.meds.tray}</p>
          <button type="button" className="link" onClick={() => go('/refill')}>{m.meds.refill}</button>
        </div>
        <div className="slotgrid" role="grid" aria-label={m.meds.gridLabel}>
          <span />
          {ROUND_KEYS.map((r) => <span key={r} className="sg-head">{m.labels.round[r]}</span>)}
          {Array.from({ length: 7 }, (_, d) => (
            <div key={d} className="sg-row" role="row">
              <span className="sg-day">{m.labels.weekdayShort[weekday(slotInfo(d * 4 + 1, refill.startDate).date)]}</span>
              {ROUND_KEYS.map((r, ri) => {
                const slot = d * 4 + ri + 1;
                const st = states[slot - 1];
                return <span key={r} className={`sg-cell ${st}`} title={m.meds.slot(slot)}>{st === 'next' ? slot : ''}</span>;
              })}
            </div>
          ))}
        </div>
        <div className="legend">
          <span><i className="sg-cell filled" /> {m.meds.legend.filled}</span>
          <span><i className="sg-cell next" /> {m.meds.legend.next}</span>
          <span><i className="sg-cell dispensed" /> {m.meds.legend.dispensed}</span>
          <span><i className="sg-cell empty" /> {m.meds.legend.empty}</span>
        </div>
      </section>

      <div className="chiprow scroll">
        <button type="button" className={`chip ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>{m.meds.all(meds.length)}</button>
        {ROUND_KEYS.map((r) => (
          <button key={r} type="button" className={`chip ${filter === r ? 'on' : ''}`} onClick={() => setFilter(r)}>
            {m.labels.round[r]} {medsForRound(meds, r).length}
          </button>
        ))}
      </div>

      {shown.map((x, i) => (
        <button key={x.id} type="button" className="card medcard" onClick={() => go(`/meds/edit/${x.id}`)}>
          <span className={`medicon c${i % 4}`}><Icon name="pill" size={20} /></span>
          <span className="grow left">
            <span className="strong block">{x.name}{x.dose ? ` ${x.dose}` : ''}</span>
            <span className="muted small block">{m.meds.perDose(x.perDose, m.labels.food[x.food], x.note)}</span>
            <span className="tags">{x.rounds.map((r) => <span key={r} className="tag">{m.labels.round[r]}</span>)}</span>
          </span>
          <Icon name="chevron" size={18} className="muted" />
        </button>
      ))}
      {shown.length === 0 && <p className="muted center">{m.meds.emptyRound}</p>}
      {hide && <p className="muted small center">{m.meds.hiddenInGroup}</p>}
    </div>
  );
}
