import { useState } from 'react';
import { FOOD_LABEL, ROUND_KEYS, ROUND_LABEL, type RoundKey } from '@yajai/contract';
import { medsForRound, refillPlan, slotInfo, slotStates, THAI_DAY_SHORT, weekday } from '@yajai/domain';
import { go } from '../router';
import { useStore } from '../store/store';
import { PageHead, PatientSwitch } from '../ui/parts';
import { Icon } from '../ui/Icon';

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
      <PageHead eyebrow={p.name} title="ตารางยา"
        action={<button type="button" className="btn primary sm" onClick={() => go('/meds/new')}><Icon name="plus" size={18} /> เพิ่มยา</button>} />
      <PatientSwitch />

      <section className="card">
        <div className="row between">
          <p className="strong">ถาดยา 7 วัน × 4 รอบ</p>
          <button type="button" className="link" onClick={() => go('/refill')}>เติมยา</button>
        </div>
        <div className="slotgrid" role="grid" aria-label="ช่องยา 28 ช่อง">
          <span />
          {ROUND_KEYS.map((r) => <span key={r} className="sg-head">{ROUND_LABEL[r]}</span>)}
          {Array.from({ length: 7 }, (_, d) => (
            <div key={d} className="sg-row" role="row">
              <span className="sg-day">{THAI_DAY_SHORT[weekday(slotInfo(d * 4 + 1, refill.startDate).date)]}</span>
              {ROUND_KEYS.map((r, ri) => {
                const slot = d * 4 + ri + 1;
                const st = states[slot - 1];
                return <span key={r} className={`sg-cell ${st}`} title={`ช่อง ${slot}`}>{st === 'next' ? slot : ''}</span>;
              })}
            </div>
          ))}
        </div>
        <div className="legend">
          <span><i className="sg-cell filled" /> มียารอจ่าย</span>
          <span><i className="sg-cell next" /> ช่องถัดไป</span>
          <span><i className="sg-cell dispensed" /> จ่ายแล้ว</span>
          <span><i className="sg-cell empty" /> ไม่มียา</span>
        </div>
      </section>

      <div className="chiprow scroll">
        <button type="button" className={`chip ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>ทั้งหมด {meds.length}</button>
        {ROUND_KEYS.map((r) => (
          <button key={r} type="button" className={`chip ${filter === r ? 'on' : ''}`} onClick={() => setFilter(r)}>
            {ROUND_LABEL[r]} {medsForRound(meds, r).length}
          </button>
        ))}
      </div>

      {shown.map((m, i) => (
        <button key={m.id} type="button" className="card medcard" onClick={() => go(`/meds/edit/${m.id}`)}>
          <span className={`medicon c${i % 4}`}><Icon name="pill" size={20} /></span>
          <span className="grow left">
            <span className="strong block">{m.name}{m.dose ? ` ${m.dose}` : ''}</span>
            <span className="muted small block">ครั้งละ {m.perDose} เม็ด · {FOOD_LABEL[m.food]}{m.note ? ` · ${m.note}` : ''}</span>
            <span className="tags">{m.rounds.map((r) => <span key={r} className="tag">{ROUND_LABEL[r]}</span>)}</span>
          </span>
          <Icon name="chevron" size={18} className="muted" />
        </button>
      ))}
      {shown.length === 0 && <p className="muted center">ยังไม่มียาในรอบนี้</p>}
      {hide && <p className="muted small center">ในกลุ่ม LINE จะไม่แสดงชื่อยา (ตั้งค่าได้ที่หน้าตั้งค่า)</p>}
    </div>
  );
}
