/**
 * The refill wizard (until phase 3 moves it onto the device API) plus the demo clock.
 * Loaded lazily and only in VITE_DEMO=1 builds, so normal builds never contain it (FR-DEMO-2).
 */
import type { Route } from '../router';
import { DemoBar } from './DemoBar';
import { Refill } from './screens/Refill';

/** `route` null renders only the demo clock bar. */
export default function DemoRoutes({ route }: { route: Route | null }) {
  if (!route) return <DemoBar />;
  return route.name === 'refill' ? <Refill key={route.patientId ?? 'active'} patientId={route.patientId} /> : null;
}
