import { useEffect, useState, type ReactNode } from 'react';
import type { RoundKey, RoundState } from '@yajai/contract';
import { fmtTime } from '@yajai/domain';
import { m } from '../messages';
import { back, go } from '../router';
import { Icon } from './Icon';

export function Avatar({ initial, tone = 'mint' }: { initial: string; tone?: 'mint' | 'peach' | 'sky' | 'sand' }) {
  return <span className={`avatar avatar-${tone}`} aria-hidden="true">{initial}</span>;
}

export function TopBar({ title, sub, onBack }: { title: string; sub?: string; onBack?: () => void }) {
  return (
    <header className="topbar">
      <button type="button" className="icon-btn" aria-label={m.common.back} onClick={onBack ?? (() => back())}>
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
export function roundChipText(round: RoundKey, state: RoundState, start: Date): { top: string; bottom: string; tone: string } {
  const top = m.labels.round[round];
  const c = m.chip;
  switch (state) {
    case 'upcoming': return { top, bottom: fmtTime(start), tone: 'muted' };
    case 'alerting': return { top, bottom: c.notTaken, tone: 'alert' };
    case 'on_time': return { top, bottom: c.taken, tone: 'ok' };
    case 'late': return { top, bottom: c.late, tone: 'late' };
    case 'confirmed': return { top, bottom: c.confirmed, tone: 'ok-soft' };
    case 'skipped': return { top, bottom: c.skipped, tone: 'muted' };
    case 'missed': return { top, bottom: c.missed, tone: 'missed' };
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

/** Shown when a link points at a patient or round that does not exist. */
export function NotFound() {
  return (
    <div className="screen">
      <TopBar title={m.common.notFoundTitle} />
      <p className="muted center">{m.common.notFoundBody}</p>
      <button type="button" className="btn primary block" onClick={() => go('/')}>{m.common.backToOverview}</button>
    </div>
  );
}

/** Loading and error states for a query, so every screen shows them the same way. */
export function Loading() {
  return <p className="muted center pad" role="status">{m.common.loading}</p>;
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="card center" role="alert">
      <p className="strong">{m.common.loadFailed}</p>
      <p className="muted small">{message}</p>
      <button type="button" className="btn outline" onClick={onRetry}>{m.common.retry}</button>
    </div>
  );
}
