/** Tabs whose API arrives in a later phase show this in normal builds instead of demo data (FR-DEMO-2). */
import { m } from '../messages';
import { PageHead } from '../ui/parts';

export function NotYet() {
  return (
    <div className="screen">
      <PageHead title={m.notYet.title} />
      <p className="card muted">{m.notYet.body}</p>
    </div>
  );
}
