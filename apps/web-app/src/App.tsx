import { useEffect, useState } from 'react';
import { pad2 } from '@yajai/domain';
import { go, useRoute, type Route } from './router';
import { useStore } from './store/store';
import { History } from './screens/History';
import { MedEdit } from './screens/MedEdit';
import { Meds } from './screens/Meds';
import { Overview } from './screens/Overview';
import { Refill } from './screens/Refill';
import { RoundDetail } from './screens/RoundDetail';
import { Settings } from './screens/Settings';
import { Urgent } from './screens/Urgent';
import { Icon } from './ui/Icon';
import { ToastHost } from './ui/parts';

const TABS = [
  { path: '/', name: 'overview', label: 'ภาพรวม', icon: 'home' },
  { path: '/meds', name: 'meds', label: 'ตารางยา', icon: 'pill' },
  { path: '/history', name: 'history', label: 'ประวัติ', icon: 'chart' },
  { path: '/settings', name: 'settings', label: 'ตั้งค่า', icon: 'settings' },
] as const;

const PRESETS = [
  { min: 8 * 60 + 15, label: 'เช้า' },
  { min: 12 * 60 + 22, label: '12:22' },
  { min: 18 * 60 + 25, label: '18:25' },
  { min: 21 * 60 + 5, label: '21:05' },
];

function Screen({ route }: { route: Route }) {
  switch (route.name) {
    case 'overview': return <Overview />;
    case 'round': return <RoundDetail patientId={route.patientId} date={route.date} round={route.round} />;
    case 'urgent': return <Urgent patientId={route.patientId} />;
    case 'meds': return <Meds />;
    case 'med-edit': return <MedEdit key={route.id ?? 'new'} id={route.id} />;
    case 'refill': return <Refill />;
    case 'history': return <History />;
    case 'settings': return <Settings />;
  }
}

/** Demo clock: the app runs on mock data, so this bar lets the team jump to interesting moments. */
function DemoBar() {
  const s = useStore();
  const [open, setOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const min = s.data.clockMin;

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => s.setClock(s.data.clockMin + 1), 1000); // 1 s = 1 min
    return () => clearInterval(t);
  }, [playing, s]);

  return (
    <div className={`demobar ${open ? 'open' : ''}`}>
      <button type="button" className="demo-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Icon name="clock" size={16} /> เวลาจำลอง <b>{pad2(Math.floor(min / 60))}:{pad2(min % 60)}</b>
      </button>
      {open && (
        <div className="demo-panel">
          <div className="demo-row">
            <button type="button" onClick={() => s.setClock(min - 10)}>−10</button>
            <button type="button" className="play" aria-label={playing ? 'หยุด' : 'เดินเวลา'} onClick={() => setPlaying(!playing)}>
              <Icon name={playing ? 'pause' : 'play'} size={16} />
            </button>
            <button type="button" onClick={() => s.setClock(min + 10)}>+10</button>
          </div>
          <div className="demo-row">
            {PRESETS.map((p) => (
              <button key={p.min} type="button" className={min === p.min ? 'on' : ''} onClick={() => s.setClock(p.min)}>{p.label}</button>
            ))}
          </div>
          <p>ข้อมูลจำลอง · ยังไม่ต่อเครื่องจริง</p>
        </div>
      )}
    </div>
  );
}

export function App() {
  const route = useRoute();
  const tab = route.name === 'round' || route.name === 'urgent' ? 'overview'
    : route.name === 'med-edit' || route.name === 'refill' ? 'meds' : route.name;
  const full = route.name === 'urgent';

  useEffect(() => { window.scrollTo(0, 0); }, [route.name]);

  return (
    <div className={`app ${full ? 'full' : ''}`}>
      <DemoBar />
      <main><Screen route={route} /></main>
      {!full && (
        <nav className="tabbar" aria-label="เมนูหลัก">
          {TABS.map((t) => (
            <button key={t.name} type="button" className={tab === t.name ? 'on' : ''} aria-current={tab === t.name ? 'page' : undefined}
              onClick={() => go(t.path)}>
              <Icon name={t.icon} size={22} />
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
      )}
      <ToastHost />
    </div>
  );
}
