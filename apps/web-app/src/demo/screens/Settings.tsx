import { GROUP_DELAYS, ROUND_KEYS } from '@yajai/contract';
import { fmtTime } from '@yajai/domain';
import { m } from '../../messages';
import { Icon } from '../../ui/Icon';
import { Avatar, PageHead, toast } from '../../ui/parts';
import { PatientSwitch } from '../PatientSwitch';
import { demoActions, useStore } from '../store';

export function Settings() {
  const s = useStore();
  const pid = s.data.activePatientId;
  const p = s.patient(pid);
  const set = s.data.settings[pid];
  const device = s.data.devices[p.deviceId];
  const standalone = window.matchMedia('(display-mode: standalone)').matches;
  const t = m.settings;
  const group = p.groupName ?? t.defaultGroup;

  return (
    <div className="screen">
      <PageHead eyebrow={p.name} title={t.title} />
      <PatientSwitch />

      <h2 className="section-title">{t.members}</h2>
      <ul className="card members">
        {p.members.map((x) => (
          <li key={x.id}>
            <Avatar initial={x.initial} tone={x.role === 'patient' ? 'peach' : x.role === 'caregiver' ? 'mint' : 'sand'} />
            <div className="grow">
              <p className="strong">{x.name}{x.id === s.me ? m.common.you : ''}{x.relation ? <span className="muted"> · {x.relation}</span> : null}</p>
              <p className="muted small">{m.labels.role[x.role]} · {m.labels.roleRights[x.role]}</p>
            </div>
          </li>
        ))}
        <li><button type="button" className="link" onClick={() => toast(t.inviteDemo)}>{t.invite}</button></li>
      </ul>

      <h2 className="section-title">{t.times}</h2>
      <section className="card grid4 times">
        {ROUND_KEYS.map((r) => <div key={r}><small className="muted">{m.labels.round[r]}</small><p className="strong">{p.schedule[r]}</p></div>)}
      </section>

      <h2 className="section-title">{t.notifications}</h2>
      <section className="card">
        <ol className="ladder">
          <li><b>{t.ladder.onTime}</b>{t.ladder.onTimeText}</li>
          <li><b>{t.ladder.plus(set.repeatPatient)}</b>{t.ladder.repeat}</li>
          <li><b>{t.ladder.plus(set.caregiver)}</b>{t.ladder.caregiver}</li>
          <li><b>{t.ladder.plus(set.group)}</b>{t.ladder.group(group)}</li>
          <li><b>{t.ladder.plus(set.finalCaregiver)}</b>{t.ladder.final}</li>
        </ol>
        <div className="field">
          <span>{t.groupDelay}</span>
          <div className="grid3">
            {GROUP_DELAYS.map((n) => (
              <button key={n} type="button" className={`toggle ${set.group === n ? 'on' : ''}`} aria-pressed={set.group === n}
                onClick={() => demoActions.setGroupDelay(pid, n)}>{t.minutes(n)}</button>
            ))}
          </div>
        </div>
        <label className="switchrow">
          <span>
            <span className="strong block">{t.hideNames}</span>
            <span className="muted small">{t.hideNamesHint}</span>
          </span>
          <input type="checkbox" className="switch" checked={set.hideDrugNames} onChange={(e) => demoActions.setHideDrugNames(pid, e.target.checked)} />
        </label>
        <p className="muted small"><Icon name="clock" size={14} />{t.night(set.nightStart, set.nightEnd)}</p>
      </section>

      <h2 className="section-title">{t.device}</h2>
      <dl className="card facts">
        <div><dt>{t.deviceId}</dt><dd>{p.deviceId}</dd></div>
        <div><dt>{t.status}</dt><dd className={device.online ? 'ok-text' : 'danger'}>{device.online ? m.common.online : m.common.offline}</dd></div>
        <div><dt>{t.lastSeen}</dt><dd>{fmtTime(new Date(device.lastSeen))}</dd></div>
        <div><dt>{t.firmware}</dt><dd>{device.fw}</dd></div>
      </dl>

      {!standalone && (
        <>
          <h2 className="section-title">{t.install}</h2>
          <section className="card small">
            <p><b>{t.installIphoneLabel}</b>{t.installIphone}</p>
            <p><b>{t.installAndroidLabel}</b>{t.installAndroid}</p>
          </section>
        </>
      )}

      <h2 className="section-title">{t.demoData}</h2>
      <section className="card">
        <p className="muted small">{t.demoNote}</p>
        <button type="button" className="btn outline block" onClick={() => {
          if (!window.confirm(t.resetConfirm)) return;
          demoActions.reset(); toast(t.resetDone);
        }}>{t.reset}</button>
      </section>
    </div>
  );
}
