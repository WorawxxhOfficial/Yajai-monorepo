import { useState } from 'react';
import { ROUND_LABEL } from '@yajai/contract';
import { medsForRound, refillPlan, slotInfo, THAI_DAY_LONG, weekday } from '@yajai/domain';
import { go } from '../router';
import { useStore } from '../store/store';
import { TopBar, toast } from '../ui/parts';
import { Icon } from '../ui/Icon';

/** Refill wizard: the device turns to each slot in order; the caregiver drops in the pills shown and presses next. */
export function Refill() {
  const s = useStore();
  const pid = s.data.activePatientId;
  const p = s.patient(pid);
  const meds = s.medsOf(pid);
  const plan = refillPlan(meds);
  const [step, setStep] = useState(-1); // -1 = intro
  const startDate = s.data.seedDate;

  if (step === -1) {
    return (
      <div className="screen">
        <TopBar title="เติมยา" sub={p.name} />
        <section className="card">
          <p className="strong">เติมยาครบ 7 วัน</p>
          <ol className="steps">
            <li>เตรียมยาทุกตัวในตารางยาไว้ใกล้มือ</li>
            <li>กด “เริ่ม” เครื่องจะหมุนจานไปที่ช่องแรก</li>
            <li>ใส่ยาตามที่แอปบอก แล้วกด “ช่องถัดไป”</li>
          </ol>
          <p className="muted small">ทั้งหมด {plan.length} ช่อง · เริ่มนับวันแรกเป็นวันนี้ (วัน{THAI_DAY_LONG[weekday(startDate)]})</p>
        </section>
        <button type="button" className="btn primary block" disabled={plan.length === 0} onClick={() => setStep(0)}>เริ่ม</button>
        {plan.length === 0 && <p className="muted center small">ยังไม่มียาในตาราง <button type="button" className="link" onClick={() => go('/meds/new')}>เพิ่มยา</button></p>}
      </div>
    );
  }

  const slot = plan[step];
  const info = slotInfo(slot, startDate);
  const inSlot = medsForRound(meds, info.round);
  const pills = inSlot.reduce((n, m) => n + m.perDose, 0);
  const last = step === plan.length - 1;

  return (
    <div className="screen">
      <TopBar title={`ช่องที่ ${slot}`} sub={`วัน${THAI_DAY_LONG[weekday(info.date)]} · รอบ${ROUND_LABEL[info.round]}`} onBack={() => setStep(step - 1)} />
      <div className="progress" aria-label={`ช่อง ${step + 1} จาก ${plan.length}`}><span style={{ width: `${((step + 1) / plan.length) * 100}%` }} /></div>
      <p className="muted small center">{step + 1} / {plan.length}</p>

      <section className="card dish">
        <p className="dish-num">{slot}</p>
        <p className="strong center">ใส่ยา {pills} เม็ด</p>
      </section>

      <section className="card">
        {inSlot.map((m) => (
          <div key={m.id} className="row between line">
            <span><Icon name="pill" size={16} /> {m.name}{m.dose ? ` ${m.dose}` : ''}</span>
            <span className="strong">× {m.perDose}</span>
          </div>
        ))}
      </section>

      <button type="button" className="btn primary block" onClick={() => {
        if (last) {
          s.finishRefill(pid);
          toast(`เติมยาครบ ${plan.length} ช่องแล้ว`);
          go('/meds');
        } else setStep(step + 1);
      }}>
        {last ? 'เสร็จสิ้น' : 'ใส่แล้ว · ช่องถัดไป'}
      </button>
    </div>
  );
}
