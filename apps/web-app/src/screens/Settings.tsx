/** Settings of one patient: members, round times, notifications, device and app install (FR-SET-1…4). */
import { useState } from 'react';
import {
  GROUP_DELAYS, ROUND_KEYS, type Patient, type Schedule, type Settings as SettingsData, type SettingsPatch,
} from '@yajai/contract';
import { can, fmtTime } from '@yajai/domain';
import { usePatchSettings, useSettings } from '../api/hooks';
import { usePressKeys } from '../api/pressKey';
import { m } from '../messages';
import { Icon } from '../ui/Icon';
import { PatientScope } from '../ui/PatientScope';
import { LoadError, Loading, toast } from '../ui/parts';
import { Members } from './Members';

const t = m.settings;

function Times({ p, schedule }: { p: Patient; schedule: Schedule }) {
  const [draft, setDraft] = useState<Schedule>(schedule);
  const patch = usePatchSettings(p.id);
  const keyFor = usePressKeys();
  const editable = can(p.myRole, 'edit_schedule');
  const changed = ROUND_KEYS.some((r) => draft[r] !== schedule[r]);
  const save = () => {
    const body: SettingsPatch = { schedule: draft };
    patch.mutate({ patch: body, key: keyFor(body) }, { onSuccess: () => toast(m.common.saved) });
  };
  return (
    <section className="card">
      <div className="grid4 times">
        {ROUND_KEYS.map((r) => (
          <label key={r}>
            <small className="muted">{m.labels.round[r]}</small>
            {editable
              ? <input type="time" value={draft[r]} required onChange={(e) => setDraft((d) => ({ ...d, [r]: e.target.value }))} />
              : <span className="strong block">{schedule[r]}</span>}
          </label>
        ))}
      </div>
      {editable && (
        <>
          <p className="muted small">{t.timesNote}</p>
          {patch.error && <p className="danger small" role="alert">{patch.error.message}</p>}
          <button type="button" className="btn primary block" disabled={!changed || patch.isPending} onClick={save}>{t.saveTimes}</button>
        </>
      )}
    </section>
  );
}

function Notifications({ p, s }: { p: Patient; s: SettingsData['escalation'] }) {
  const patch = usePatchSettings(p.id);
  const keyFor = usePressKeys();
  const editable = can(p.myRole, 'edit_settings');
  const group = p.lineGroupName ?? t.defaultGroup;
  const change = (escalation: NonNullable<SettingsPatch['escalation']>) => {
    const body: SettingsPatch = { escalation };
    patch.mutate({ patch: body, key: keyFor(body) }, { onSuccess: () => toast(m.common.saved) });
  };
  return (
    <section className="card">
      <ol className="ladder">
        <li><b>{t.ladder.onTime}</b>{t.ladder.onTimeText}</li>
        <li><b>{t.ladder.plus(s.repeatPatient)}</b>{t.ladder.repeat}</li>
        <li><b>{t.ladder.plus(s.caregiver)}</b>{t.ladder.caregiver}</li>
        <li><b>{t.ladder.plus(s.group)}</b>{t.ladder.group(group)}</li>
        <li><b>{t.ladder.plus(s.finalCaregiver)}</b>{t.ladder.final}</li>
      </ol>
      <div className="field">
        <span>{t.groupDelay}</span>
        <div className="grid3">
          {GROUP_DELAYS.map((n) => (
            <button key={n} type="button" className={`toggle ${s.group === n ? 'on' : ''}`} aria-pressed={s.group === n}
              disabled={!editable || patch.isPending} onClick={() => change({ group: n })}>{t.minutes(n)}</button>
          ))}
        </div>
      </div>
      <label className="switchrow">
        <span><span className="strong block">{t.hideNames}</span><span className="muted small">{t.hideNamesHint}</span></span>
        <input type="checkbox" className="switch" checked={s.hideDrugNames} disabled={!editable || patch.isPending}
          onChange={(e) => change({ hideDrugNames: e.target.checked })} />
      </label>
      <label className="switchrow">
        <span><span className="strong block">{t.notifyTaken}</span><span className="muted small">{t.notifyTakenHint}</span></span>
        <input type="checkbox" className="switch" checked={s.notifyGroupOnTaken} disabled={!editable || patch.isPending}
          onChange={(e) => change({ notifyGroupOnTaken: e.target.checked })} />
      </label>
      <p className="muted small"><Icon name="clock" size={14} />{t.night(s.nightStart, s.nightEnd)}</p>
      {patch.error && <p className="danger small" role="alert">{patch.error.message}</p>}
    </section>
  );
}

function Device({ p }: { p: Patient }) {
  const d = p.device;
  if (!d) return <p className="card muted">{t.noDevice}</p>;
  return (
    <dl className="card facts">
      <div><dt>{t.deviceId}</dt><dd>{d.id}</dd></div>
      <div><dt>{t.status}</dt><dd className={d.online ? 'ok-text' : 'danger'}>{d.online ? m.common.online : m.common.offline}</dd></div>
      {d.lastSeenAt && <div><dt>{t.lastSeen}</dt><dd>{fmtTime(new Date(d.lastSeenAt))}</dd></div>}
      {d.fw && <div><dt>{t.firmware}</dt><dd>{d.fw}</dd></div>}
    </dl>
  );
}

function PatientSettings({ p }: { p: Patient }) {
  const q = useSettings(p.id);
  const standalone = window.matchMedia('(display-mode: standalone)').matches;
  return (
    <>
      <h2 className="section-title">{t.members}</h2>
      <Members p={p} />
      {q.isPending && <Loading />}
      {q.isError && <LoadError message={q.error.message} onRetry={() => void q.refetch()} />}
      {q.data && (
        <>
          <h2 className="section-title">{t.times}</h2>
          <Times key={JSON.stringify(q.data.schedule)} p={p} schedule={q.data.schedule} />
          <h2 className="section-title">{t.notifications}</h2>
          <Notifications p={p} s={q.data.escalation} />
        </>
      )}
      <h2 className="section-title">{t.device}</h2>
      <Device p={p} />
      {!standalone && (
        <>
          <h2 className="section-title">{t.install}</h2>
          <section className="card small">
            <p><b>{t.installIphoneLabel}</b>{t.installIphone}</p>
            <p><b>{t.installAndroidLabel}</b>{t.installAndroid}</p>
          </section>
        </>
      )}
    </>
  );
}

export function Settings({ patientId }: { patientId?: string }) {
  return (
    <PatientScope tab="settings" patientId={patientId} title={t.title}>
      {(p) => <PatientSettings p={p} />}
    </PatientScope>
  );
}
