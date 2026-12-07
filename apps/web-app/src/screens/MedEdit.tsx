import { useState } from 'react';
import { FOOD_LABEL, ROUND_KEYS, ROUND_LABEL, type FoodTiming, type RoundKey } from '@yajai/contract';
import type { Medication } from '../store/demoTypes';
import { back } from '../router';
import { useStore } from '../store/store';
import { TopBar, toast } from '../ui/parts';
import { Icon } from '../ui/Icon';

export function MedEdit({ id }: { id?: string }) {
  const s = useStore();
  const pid = s.data.activePatientId;
  const existing = id ? s.data.meds.find((m) => m.id === id) : undefined;
  const [med, setMed] = useState<Medication>(existing ?? {
    id: `m-${Date.now().toString(36)}`, patientId: pid, name: '', dose: '', perDose: 1, rounds: ['morning'], food: 'after', note: '',
  });
  const p = s.patient(med.patientId);
  const set = <K extends keyof Medication>(k: K, v: Medication[K]) => setMed((m) => ({ ...m, [k]: v }));
  const toggleRound = (r: RoundKey) =>
    set('rounds', med.rounds.includes(r) ? med.rounds.filter((x) => x !== r) : ROUND_KEYS.filter((x) => x === r || med.rounds.includes(x)));
  const valid = med.name.trim() !== '' && med.rounds.length > 0 && med.perDose > 0;

  return (
    <div className="screen">
      <TopBar title={existing ? 'แก้ไขยา' : 'เพิ่มยา'} sub={p.name} />
      <form className="card form" onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        s.saveMed({ ...med, name: med.name.trim() });
        toast(existing ? 'บันทึกการแก้ไขแล้ว' : `เพิ่ม ${med.name.trim()} แล้ว · เติมยารอบหน้าจะมียานี้ด้วย`);
        back('/meds');
      }}>
        <label>ชื่อยา<input value={med.name} onChange={(e) => set('name', e.target.value)} placeholder="เช่น ยาลดความดัน" required /></label>
        <label>ขนาด (ถ้ามี)<input value={med.dose ?? ''} onChange={(e) => set('dose', e.target.value)} placeholder="เช่น 5 mg" /></label>

        <div className="field">
          <span>ครั้งละกี่เม็ด</span>
          <div className="stepper">
            <button type="button" aria-label="ลด" onClick={() => set('perDose', Math.max(1, med.perDose - 1))}><Icon name="minus" size={18} /></button>
            <output>{med.perDose}</output>
            <button type="button" aria-label="เพิ่ม" onClick={() => set('perDose', Math.min(4, med.perDose + 1))}><Icon name="plus" size={18} /></button>
          </div>
        </div>

        <div className="field">
          <span>กินรอบไหนบ้าง</span>
          <div className="grid4">
            {ROUND_KEYS.map((r) => (
              <button key={r} type="button" className={`toggle ${med.rounds.includes(r) ? 'on' : ''}`} aria-pressed={med.rounds.includes(r)} onClick={() => toggleRound(r)}>
                {ROUND_LABEL[r]}<small>{p.schedule[r]}</small>
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <span>กินเมื่อไร</span>
          <div className="grid3">
            {(Object.keys(FOOD_LABEL) as FoodTiming[]).map((f) => (
              <button key={f} type="button" className={`toggle ${med.food === f ? 'on' : ''}`} aria-pressed={med.food === f} onClick={() => set('food', f)}>{FOOD_LABEL[f]}</button>
            ))}
          </div>
        </div>

        <label>หมายเหตุ<input value={med.note ?? ''} onChange={(e) => set('note', e.target.value)} placeholder="เช่น ตามแพทย์สั่ง" /></label>

        <button type="submit" className="btn primary block" disabled={!valid}>บันทึก</button>
        {existing && (
          <button type="button" className="btn danger-outline block" onClick={() => {
            if (!window.confirm(`ลบ ${existing.name} ออกจากตารางยา?`)) return;
            s.deleteMed(existing.id); toast('ลบยาแล้ว'); back('/meds');
          }}>ลบยานี้</button>
        )}
      </form>
    </div>
  );
}
