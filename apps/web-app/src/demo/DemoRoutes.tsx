/**
 * The tabs that still run on demo data (until phase 2 moves them onto the API) plus the demo clock.
 * Loaded lazily and only in VITE_DEMO=1 builds, so normal builds never contain it (FR-DEMO-2).
 */
import type { Route } from '../router';
import { DemoBar } from './DemoBar';
import { History } from './screens/History';
import { MedEdit } from './screens/MedEdit';
import { Meds } from './screens/Meds';
import { Refill } from './screens/Refill';
import { Settings } from './screens/Settings';
import { Urgent } from './screens/Urgent';

function DemoScreen({ route }: { route: Route }) {
  switch (route.name) {
    case 'urgent': return <Urgent patientId={route.patientId} />;
    case 'meds': return <Meds />;
    case 'med-edit': return <MedEdit key={route.id ?? 'new'} id={route.id} />;
    case 'refill': return <Refill key={route.patientId ?? 'active'} patientId={route.patientId} />;
    case 'history': return <History />;
    case 'settings': return <Settings />;
    case 'overview':
    case 'round': return null;
  }
}

/** `route` null renders only the demo clock bar. */
export default function DemoRoutes({ route }: { route: Route | null }) {
  return route ? <DemoScreen route={route} /> : <DemoBar />;
}
