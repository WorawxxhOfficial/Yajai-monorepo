/** D1 overview: one card per patient the caller looks after, ordered by what needs attention (FR-D1). */
import { useEffect } from 'react';
import type { TodayResponse } from '@yajai/contract';
import { alertStage, fmtTime, offlineBanner, overviewRank, sortOverview, weekday, type AlertStage } from '@yajai/domain';
import { useMe, usePatients, useTodayMany } from '../api/hooks';
import { m } from '../messages';
import { go, redirect } from '../router';
import { Icon } from '../ui/Icon';
import { LoadError, Loading, PageHead, roundChipText } from '../ui/parts';

type RoundDto = TodayResponse['rounds'][number];

const roundPath = (patientId: string, r: RoundDto) => `/round/${patientId}/${r.date}/${r.round}`;
const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, '')}`;
const rankOf = (t: TodayResponse) => overviewRank({ urgent: t.urgent !== null, states: t.rounds.map((r) => r.state) });

function stageText(stage: AlertStage, r: RoundDto): string {
  const s = m.overview.stage;
  switch (stage) {
    case 'snoozed': return s.snoozed(r.snoozedUntil ? fmtTime(new Date(r.snoozedUntil)) : '');
    case 'group': return r.record?.claim?.active ? s.groupClaimed : s.groupUnclaimed;
    case 'caregiver': return s.caregiver;
    case 'device': return s.device;
  }
}

function TodayStatus({ t }: { t: TodayResponse }) {
  const o = m.overview;
  const now = new Date(t.serverTime);
  const pid = t.patient.id;
  const alerting = t.rounds.find((r) => r.state === 'alerting');
  if (t.urgent) {
    const rounds = t.urgent.rounds.map((r) => `${m.labels.round[r.round]} ${fmtTime(new Date(r.start))}`).join(o.urgentAnd);
    return (
      <div className="notice urgent">
        <p className="notice-title"><Icon name="alert" size={18} /> {o.urgentTitle}</p>
        <p className="small">{o.urgentBody(rounds)}</p>
        <button type="button" className="btn danger block" onClick={() => go(`/urgent/${pid}`)}>{o.urgentAction}</button>
      </div>
    );
  }
  if (alerting) {
    const snoozed = alerting.snoozedUntil !== null && new Date(alerting.snoozedUntil) > now;
    return (
      <div className="notice alert">
        <p className="notice-title">{o.alertTitle(alerting.round)}</p>
        <p className="small">{o.alertBody(alerting.minutesLate, stageText(alertStage(alerting.steps, snoozed), alerting))}</p>
        <button type="button" className="btn primary block" onClick={() => go(roundPath(pid, alerting))}>{o.alertAction}</button>
      </div>
    );
  }
  if (t.rounds.length === 0) return <p className="muted small">{o.noRoundsToday}</p>;
  const done = t.rounds.filter((r) => r.state === 'on_time' || r.state === 'late' || r.state === 'confirmed').length;
  const due = t.rounds.filter((r) => r.state !== 'upcoming').length;
  const next = t.rounds.find((r) => r.state === 'upcoming');
  return <p className="muted small">{o.doneSummary(done, due)}{next ? o.nextRound(fmtTime(new Date(next.start))) : ''}</p>;
}

function PatientCard({ t }: { t: TodayResponse }) {
  const p = t.patient;
  const rank = rankOf(t);
  const allGood = rank === 2 && t.rounds.every((r) => r.state !== 'missed');
  return (
    <article className={`card patient-card ${rank === 0 ? 'urgent' : rank === 1 ? 'alert' : ''}`}>
      <div className="row">
        <span className="avatar avatar-peach" aria-hidden="true">{p.initial}</span>
        <div className="grow">
          <h2>{p.displayName}</h2>
          <p className="muted small">{t.device ? m.overview.device(t.device.id, t.device.online) : m.overview.noDevice}</p>
        </div>
        {allGood && <span className="pill ok">{m.overview.allGood}</span>}
        {p.phone && <a className="icon-btn" href={telHref(p.phone)} aria-label={m.common.call}><Icon name="phone" size={18} /></a>}
      </div>
      <TodayStatus t={t} />
      {t.rounds.length > 0 && (
        <div className="chips4">
          {t.rounds.map((r) => {
            const c = roundChipText(r.round, r.state, new Date(r.start));
            return (
              <button key={r.round} type="button" className={`rchip ${c.tone}`} onClick={() => go(roundPath(p.id, r))}>
                <span>{c.top}</span><small>{c.bottom}</small>
              </button>
            );
          })}
        </div>
      )}
    </article>
  );
}

/** FR-D1-4: low stock and long-offline banners under the cards. */
function Banners({ list }: { list: TodayResponse[] }) {
  const o = m.overview;
  return (
    <>
      {list.map((t) => t.stock?.low && (
        <div key={`stock-${t.patient.id}`} className="card row stock">
          <span className="stock-icon"><Icon name="info" size={18} /></span>
          <div className="grow">
            <p className="strong">{o.lowStock(t.patient.displayName, t.stock.remainingRounds)}</p>
            {t.stock.refillDueDate && <p className="muted small">{o.refillBy(m.labels.weekdayLong[weekday(t.stock.refillDueDate)])}</p>}
          </div>
          <button type="button" className="link" onClick={() => go(`/refill/${t.patient.id}`)}>{o.refill}</button>
        </div>
      ))}
      {list.map((t) => t.device && offlineBanner(
        { online: t.device.online, lastSeenAt: t.device.lastSeenAt ? new Date(t.device.lastSeenAt) : null }, new Date(t.serverTime),
      ) && (
        <div key={`offline-${t.patient.id}`} className="card row stock">
          <span className="stock-icon"><Icon name="alert" size={18} /></span>
          <p className="strong grow">{o.deviceOffline(t.patient.displayName)}</p>
        </div>
      ))}
    </>
  );
}

export function Overview() {
  const me = useMe();
  const patients = usePatients();
  const ids = (patients.data ?? []).map((p) => p.id);
  const todays = useTodayMany(ids);
  const title = m.overview.hello(me.data?.displayName ?? '');
  // not while refetching: a cached empty list may be about to gain the patient just joined or created
  const empty = patients.data?.length === 0 && !patients.isFetching;
  // a new account starts with onboarding (FR-ONB-1); replace, so "back" does not bounce between the two
  useEffect(() => { if (empty) redirect('/add'); }, [empty]);

  if (patients.isPending) return <div className="screen"><PageHead title={title} /><Loading /></div>;
  if (patients.isError) {
    return <div className="screen"><PageHead title={title} /><LoadError message={patients.error.message} onRetry={() => void patients.refetch()} /></div>;
  }
  if (empty) return <div className="screen"><PageHead eyebrow={m.overview.eyebrow} title={title} /><Loading /></div>;

  const loaded = todays.flatMap((q) => (q.data ? [q.data] : []));
  const failed = todays.find((q) => q.isError);
  const cards = sortOverview(loaded, rankOf);

  return (
    <div className="screen">
      <PageHead eyebrow={m.overview.eyebrow} title={title} />
      {failed?.error && <LoadError message={failed.error.message} onRetry={() => void failed.refetch()} />}
      <div className="cards">
        {cards.map((t) => <PatientCard key={t.patient.id} t={t} />)}
      </div>
      {loaded.length < ids.length && !failed && <Loading />}
      <Banners list={loaded} />
      <button type="button" className="link center block" onClick={() => go('/add')}>{m.addPatient.start}</button>
      <div className="quick3">
        <button type="button" className="quick" onClick={() => go('/meds')}><Icon name="pill" /><span>{m.overview.quick.meds}</span></button>
        <button type="button" className="quick" onClick={() => go('/history')}><Icon name="chart" /><span>{m.overview.quick.history}</span></button>
        <button type="button" className="quick" onClick={() => go('/settings')}><Icon name="users" /><span>{m.overview.quick.members}</span></button>
      </div>
    </div>
  );
}
