import { fmtTime } from '@yajai/domain';
import { m } from '../../messages';
import { back, go } from '../../router';
import { Icon } from '../../ui/Icon';
import { NotFound, toast } from '../../ui/parts';
import { demoActions, useStore } from '../store';

export function Urgent({ patientId }: { patientId: string }) {
  const s = useStore();
  const p = s.findPatient(patientId);
  if (!p) return <NotFound />;
  const u = s.urgent(patientId);
  const t = m.urgent;
  if (!u) {
    return (
      <div className="screen urgent-screen calm">
        <p className="center strong">{t.none}</p>
        <button type="button" className="btn primary block" onClick={() => go('/')}>{m.common.backToOverview}</button>
      </div>
    );
  }
  const device = s.data.devices[p.deviceId];
  const neighbour = p.members.find((x) => x.role === 'group');

  return (
    <div className="screen urgent-screen">
      <button type="button" className="icon-btn ghost" aria-label={m.common.back} onClick={() => back('/')}><Icon name="back" /></button>
      <div className="urgent-head">
        <span className="urgent-icon"><Icon name="alert" size={36} /></span>
        <p className="eyebrow danger">{t.eyebrow}</p>
        <h1>{t.title(p.name)}<br />{t.titleLine2}</h1>
        <p>{t.rounds(u.rounds.map((r) => `${m.labels.round[r.round]} ${fmtTime(r.start)}`).join(t.and))}</p>
        <p>{t.maybe}</p>
      </div>

      <dl className="card facts">
        <div><dt>{t.device}</dt><dd>{t.deviceValue(device.online)}</dd></div>
        <div><dt>{t.tray}</dt><dd>{t.trayValue(device.trayHasPills)}</dd></div>
        <div><dt>{t.notified}</dt><dd>{t.notifiedValue(p.groupName ?? t.defaultGroup)}</dd></div>
      </dl>

      <a className="btn danger block" href={`tel:${(p.phone ?? '').replace(/-/g, '')}`}><Icon name="phone" size={18} /> {t.call(p.name)}</a>
      {neighbour && (
        <button type="button" className="btn danger-outline block" onClick={() => toast(t.askNeighbourDone(neighbour.name))}>
          {t.askNeighbour(neighbour.name, neighbour.relation ?? '')}
        </button>
      )}
      <button type="button" className="btn primary block"
        onClick={() => { demoActions.ackUrgent(patientId, u.lastMissedId); toast(t.ackDone); go('/'); }}>
        {t.ack(p.name)}
      </button>
      <p className="small center muted">{t.renotifyNote}</p>
    </div>
  );
}
