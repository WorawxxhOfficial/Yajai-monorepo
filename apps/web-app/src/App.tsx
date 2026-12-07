/** App shell: sign-in gate, navigation (bottom tabs on phones, sidebar from 1024 px) and the screen for the route. */
import { lazy, Suspense, useEffect } from 'react';
import { ApiError } from './api/client';
import { isPatientOnly } from '@yajai/domain';
import { useLogout, useMe, usePatients } from './api/hooks';
import { m } from './messages';
import { go, useRoute, type Route } from './router';
import { Auth } from './screens/Auth';
import { History } from './screens/History';
import { InviteAccept } from './screens/InviteAccept';
import { MedEdit } from './screens/MedEdit';
import { Meds } from './screens/Meds';
import { Onboarding } from './screens/Onboarding';
import { Overview } from './screens/Overview';
import { Pair } from './screens/Pair';
import { PatientMode } from './screens/PatientMode';
import { Refill } from './screens/Refill';
import { ResetPassword } from './screens/ResetPassword';
import { RoundDetail } from './screens/RoundDetail';
import { Settings } from './screens/Settings';
import { Urgent } from './screens/Urgent';
import { Icon } from './ui/Icon';
import { LoadError, Loading, ToastHost, TopBar } from './ui/parts';

// Vite turns the condition into a constant, so normal builds drop the demo chunk entirely (FR-DEMO-2).
const DemoBar = import.meta.env.VITE_DEMO === '1' ? lazy(() => import('./demo/DemoBar').then((x) => ({ default: x.DemoBar }))) : null;

const TABS = [
  { path: '/', name: 'overview', label: m.nav.overview, icon: 'home' },
  { path: '/meds', name: 'meds', label: m.nav.meds, icon: 'pill' },
  { path: '/history', name: 'history', label: m.nav.history, icon: 'chart' },
  { path: '/settings', name: 'settings', label: m.nav.settings, icon: 'settings' },
] as const;

const tabOf = (route: Route) => {
  if (route.name === 'round' || route.name === 'urgent' || route.name === 'invite' || route.name === 'add' || route.name === 'reset') return 'overview';
  if (route.name === 'med-edit' || route.name === 'refill') return 'meds';
  if (route.name === 'pair') return 'settings';
  return route.name;
};

function Screen({ route }: { route: Route }) {
  switch (route.name) {
    case 'overview': return <Overview />;
    case 'round': return <RoundDetail key={`${route.patientId}/${route.date}/${route.round}`} {...route} />;
    case 'urgent': return <Urgent key={route.patientId} patientId={route.patientId} />;
    case 'meds': return <Meds patientId={route.patientId} />;
    case 'med-edit': return <MedEdit key={`${route.patientId}/${route.id ?? 'new'}`} patientId={route.patientId} id={route.id} />;
    case 'history': return <History patientId={route.patientId} />;
    case 'settings': return <Settings patientId={route.patientId} />;
    case 'invite': return <InviteAccept token={route.token} />;
    case 'refill': return <Refill key={route.patientId ?? 'first'} patientId={route.patientId} />;
    case 'add': return <div className="screen"><TopBar title={m.addPatient.title} /><Onboarding /></div>;
    case 'reset': return null;
    case 'pair': return <Pair key={`${route.deviceId}/${route.code}`} deviceId={route.deviceId} code={route.code} />;
  }
}

function Nav({ route }: { route: Route }) {
  const logout = useLogout();
  const tab = tabOf(route);
  return (
    <nav className="tabbar" aria-label={m.nav.label}>
      <p className="nav-brand">{m.nav.brand}</p>
      {TABS.map((t) => (
        <button key={t.name} type="button" className={tab === t.name ? 'on' : ''} aria-current={tab === t.name ? 'page' : undefined}
          onClick={() => go(t.path)}>
          <Icon name={t.icon} size={22} />
          <span>{t.label}</span>
        </button>
      ))}
      <button type="button" className="nav-logout" disabled={logout.isPending} onClick={() => logout.mutate()}>
        <Icon name="back" size={22} />
        <span>{m.nav.logout}</span>
      </button>
    </nav>
  );
}

function Shell({ route }: { route: Route }) {
  const me = useMe();
  const patients = usePatients(me.isSuccess);
  const full = route.name === 'urgent';

  // a reset link works whether or not someone is signed in on this browser (FR-AUTH-4)
  if (route.name === 'reset') return <ResetPassword token={route.token} />;
  if (me.isPending) return <Loading />;
  if (me.isError) {
    if (me.error instanceof ApiError && me.error.code === 'UNAUTHENTICATED') return <Auth />;
    return <main className="auth"><LoadError message={me.error.message} onRetry={() => void me.refetch()} /></main>;
  }
  if (patients.isPending) return <Loading />;
  if (patients.data && isPatientOnly(patients.data.map((p) => p.myRole)) && (route.name === 'overview' || route.name === 'round')) {
    return <PatientMode patients={patients.data} route={route} />;
  }
  return (
    <div className={`app ${full ? 'full' : ''}`}>
      {DemoBar && <Suspense fallback={null}><DemoBar /></Suspense>}
      {!full && <Nav route={route} />}
      <main><Screen route={route} /></main>
    </div>
  );
}

export function App() {
  const route = useRoute();
  useEffect(() => { window.scrollTo(0, 0); }, [route.name]);
  // one toast host for every branch, so a toast sent just before the shell switches (sign-in, joining) still shows
  return <><Shell route={route} /><ToastHost /></>;
}
