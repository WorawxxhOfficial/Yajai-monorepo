import { useEffect, useState, type ReactNode } from 'react';
import { ROUND_LABEL, type RoundState } from '@yajai/contract';
import { fmtTime } from '@yajai/domain';
import { back, go } from '../router';
import { Icon } from './Icon';
import { useStore, type DayRound } from '../store/store';

export function Avatar({ initial, tone = 'mint' }: { initial: string; tone?: 'mint' | 'peach' | 'sky' | 'sand' }) {
  return <span className={`avatar avatar-${tone}`} aria-hidden="true">{initial}</span>;
}

export function TopBar({ title, sub, onBack }: { title: string; sub?: string; onBack?: () => void }) {
  return (
    <header className="topbar">
      <button type="button" className="icon-btn" aria-label="ย้อนกลับ" onClick={onBack ?? (() => back())}>
        <Icon name="back" />
      </button>
      <div className="topbar-text">
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
    </header>
  );
}

export function PageHead({ eyebrow, title, action }: { eyebrow?: string; title: string; action?: ReactNode }) {
  return (
    <header className="pagehead">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
      </div>
      {action}
    </header>
  );
}

/** Short label for a round chip on the overview card. */
export function roundChipText(r: DayRound): { top: string; bottom: string; tone: string } {
  const top = ROUND_LABEL[r.round];
  switch (r.state) {
    case 'upcoming': return { top, bottom: fmtTime(r.start), tone: 'muted' };
    case 'alerting': return { top, bottom: 'ยังไม่กิน', tone: 'alert' };
    case 'on_time': return { top, bottom: 'กินแล้ว', tone: 'ok' };
    case 'late': return { top, bottom: 'กินช้า', tone: 'late' };
    case 'confirmed': return { top, bottom: 'ยืนยันแล้ว', tone: 'ok-soft' };
    case 'skipped': return { top, bottom: 'ข้าม', tone: 'muted' };
    case 'missed': return { top, bottom: 'พลาด', tone: 'missed' };
  }
}

export const STATE_TONE: Record<RoundState, string> = {
  on_time: 'ok', late: 'late', confirmed: 'ok-soft', skipped: 'skip', missed: 'missed', upcoming: 'future', alerting: 'alert',
};

/** Global toast: call toast('...') from anywhere, render <ToastHost /> once. */
const listeners = new Set<(t: string) => void>();
export const toast = (text: string) => listeners.forEach((l) => l(text));

export function ToastHost() {
  const [text, setText] = useState('');
  const [key, setKey] = useState(0);
  useEffect(() => {
    const l = (t: string) => { setText(t); setKey((k) => k + 1); };
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  useEffect(() => {
    if (!text) return;
    const t = setTimeout(() => setText(''), 2800);
    return () => clearTimeout(t);
  }, [text, key]);
  return text ? <div className="toast" role="status" key={key}>{text}</div> : null;
}

/** Segmented switch between patients for the per-patient tabs. */
export function PatientSwitch() {
  const s = useStore();
  if (s.data.patients.length < 2) return null;
  return (
    <div className="seg" role="tablist" aria-label="เลือกผู้ใช้ยา">
      {s.data.patients.map((p) => (
        <button key={p.id} type="button" role="tab" aria-selected={s.data.activePatientId === p.id}
          className={s.data.activePatientId === p.id ? 'on' : ''} onClick={() => s.setActivePatient(p.id)}>
          {p.name}
        </button>
      ))}
    </div>
  );
}

/** Shown when a link points at a patient or round that does not exist. */
export function NotFound() {
  return (
    <div className="screen">
      <TopBar title="ไม่พบข้อมูล" />
      <p className="muted center">ลิงก์นี้อาจเก่าหรือพิมพ์ผิด</p>
      <button type="button" className="btn primary block" onClick={() => go('/')}>กลับหน้าภาพรวม</button>
    </div>
  );
}
