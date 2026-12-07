/** Demo clock: lets the team jump to interesting moments in the demo data (FR-DEMO-1). */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { pad2 } from '@yajai/domain';
import { m } from '../messages';
import { Icon } from '../ui/Icon';
import { demoData } from './data';
import { demoActions, useDemoData } from './store';

const PRESETS = [
  { min: 8 * 60 + 15, label: m.labels.round.morning },
  { min: 12 * 60 + 22, label: '12:22' },
  { min: 18 * 60 + 25, label: '18:25' },
  { min: 21 * 60 + 5, label: '21:05' },
];

export function DemoBar() {
  const data = useDemoData();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const min = data.clockMin;

  // demo data changed (clock or a store action): every query re-reads it
  useEffect(() => demoData.subscribe(() => { void qc.invalidateQueries(); }), [qc]);

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => demoActions.setClock(demoData.get().clockMin + 1), 1000); // 1 s = 1 min
    return () => clearInterval(t);
  }, [playing]);

  return (
    <div className={`demobar ${open ? 'open' : ''}`}>
      <button type="button" className="demo-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Icon name="clock" size={16} /> {m.demo.clock} <b>{pad2(Math.floor(min / 60))}:{pad2(min % 60)}</b>
      </button>
      {open && (
        <div className="demo-panel">
          <div className="demo-row">
            <button type="button" onClick={() => demoActions.setClock(min - 10)}>−10</button>
            <button type="button" className="play" aria-label={playing ? m.demo.pause : m.demo.play} onClick={() => setPlaying(!playing)}>
              <Icon name={playing ? 'pause' : 'play'} size={16} />
            </button>
            <button type="button" onClick={() => demoActions.setClock(min + 10)}>+10</button>
          </div>
          <div className="demo-row">
            {PRESETS.map((p) => (
              <button key={p.min} type="button" className={min === p.min ? 'on' : ''} onClick={() => demoActions.setClock(p.min)}>{p.label}</button>
            ))}
          </div>
          <p>{m.demo.note}</p>
        </div>
      )}
    </div>
  );
}
