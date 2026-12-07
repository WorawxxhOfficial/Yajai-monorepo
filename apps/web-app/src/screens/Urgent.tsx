/** D3 urgent screen: two missed rounds in a row, how to reach the patient, and "checked, safe" (FR-D3). */
import { fmtTime, can } from '@yajai/domain';
import { ApiError } from '../api/client';
import { useAckUrgent, useToday } from '../api/hooks';
import { usePressKeys } from '../api/pressKey';
import { m } from '../messages';
import { back, go } from '../router';
import { Icon } from '../ui/Icon';
import { LoadError, Loading, NotFound, toast } from '../ui/parts';

const t = m.urgent;

export function Urgent({ patientId }: { patientId: string }) {
  const q = useToday(patientId);
  const ack = useAckUrgent(patientId);
  const keyFor = usePressKeys();
  if (q.isPending) return <div className="screen urgent-screen"><Loading /></div>;
  if (q.isError) {
    if (q.error instanceof ApiError && (q.error.code === 'NOT_FOUND' || q.error.code === 'VALIDATION_FAILED')) return <NotFound />;
    return <div className="screen"><LoadError message={q.error.message} onRetry={() => void q.refetch()} /></div>;
  }
  const { patient: p, urgent: u, device } = q.data;
  if (!u) {
    return (
      <div className="screen urgent-screen calm">
        <p className="center strong">{t.none}</p>
        <button type="button" className="btn primary block" onClick={() => go('/')}>{m.common.backToOverview}</button>
      </div>
    );
  }
  const press = () => ack.mutate({ lastMissedRound: u.lastMissedRound, key: keyFor(u.lastMissedRound) }, {
    onSuccess: () => { toast(t.ackDone); go('/'); },
  });

  return (
    <div className="screen urgent-screen">
      <button type="button" className="icon-btn ghost" aria-label={m.common.back} onClick={() => back('/')}><Icon name="back" /></button>
      <div className="urgent-head">
        <span className="urgent-icon"><Icon name="alert" size={36} /></span>
        <p className="eyebrow danger">{t.eyebrow}</p>
        <h1>{t.title(p.displayName)}<br />{t.titleLine2}</h1>
        <p>{t.rounds(u.rounds.map((r) => `${m.labels.round[r.round]} ${fmtTime(new Date(r.start))}`).join(t.and))}</p>
        <p>{t.maybe}</p>
      </div>

      <dl className="card facts">
        <div><dt>{t.device}</dt><dd>{device ? t.deviceValue(device.online) : t.noDevice}</dd></div>
        {device && <div><dt>{t.tray}</dt><dd>{t.trayValue(device.trayHasPills)}</dd></div>}
        <div><dt>{t.notified}</dt><dd>{t.notifiedValue(u.notified)}</dd></div>
      </dl>

      {p.phone && <a className="btn danger block" href={`tel:${p.phone.replace(/[^0-9+]/g, '')}`}><Icon name="phone" size={18} /> {t.call(p.displayName)}</a>}
      {can(p.myRole, 'ack_urgent') && (
        <button type="button" className="btn primary block" disabled={ack.isPending} onClick={press}>{t.ack(p.displayName)}</button>
      )}
      {ack.error && <p className="danger small center" role="alert">{ack.error.message}</p>}
      <p className="small center muted">{t.renotifyNote}</p>
    </div>
  );
}
