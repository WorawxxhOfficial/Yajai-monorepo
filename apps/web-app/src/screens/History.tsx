/** History of one patient: 7 or 30 days, adherence, the activity feed and the doctor's CSV (FR-HIS-1…4). */
import { useState } from 'react';
import { HISTORY_RANGES, type ActivityItem, type HistoryResponse, type Patient } from '@yajai/contract';
import { addDays, dateKey, daysBetween, fmtPercent, fmtTime, weekday } from '@yajai/domain';
import { useActivity, useHistory, useHistoryCsv } from '../api/hooks';
import { m } from '../messages';
import { go } from '../router';
import { PatientScope } from '../ui/PatientScope';
import { LoadError, Loading, STATE_TONE } from '../ui/parts';

const h = m.history;
const LEGEND = ['ok', 'late', 'ok-soft', 'skip', 'missed'] as const;
type Range = (typeof HISTORY_RANGES)[number];

function Stats({ data }: { data: HistoryResponse }) {
  const n = (k: keyof HistoryResponse['counts']) => data.counts[k] ?? 0;
  return (
    <section className="card statcard">
      <div>
        <p className="big">{fmtPercent(data.adherence.percent)}</p>
        <p className="muted small">{h.takenOf(data.adherence.taken, data.adherence.total)}</p>
      </div>
      <dl className="mini">
        <div><dt>{h.late}</dt><dd>{n('late')}</dd></div>
        <div><dt>{h.confirmed}</dt><dd>{n('confirmed')}</dd></div>
        <div><dt>{h.skipped}</dt><dd>{n('skipped')}</dd></div>
        <div><dt>{h.missed}</dt><dd className={n('missed') ? 'danger' : ''}>{n('missed')}</dd></div>
      </dl>
    </section>
  );
}

function Grid({ p, data, today }: { p: Patient; data: HistoryResponse; today: string }) {
  if (data.rounds.length === 0) return <p className="card muted center">{h.noRounds}</p>;
  const head = (d: string) => (d === today ? m.common.today : m.labels.weekdayShort[weekday(d)]);
  return (
    <section className="card">
      <div className="hgrid-scroll">
        <div className="hgrid" style={{ gridTemplateColumns: `3.2rem repeat(${data.days.length}, minmax(1.6rem, 1fr))` }}>
          <span />
          {data.days.map((d) => <span key={d.date} className={`hg-head ${d.date === today ? 'today' : ''}`}>{head(d.date)}</span>)}
          {data.rounds.map((r) => (
            <div key={r} className="hg-row">
              <span className="hg-label">{m.labels.round[r]}</span>
              {data.days.map((d) => {
                const cell = d.cells.find((c) => c.round === r);
                if (!cell) return <span key={d.date} className="hg-cell none" />;
                const tone = STATE_TONE[cell.state];
                return (
                  <button key={d.date} type="button" className={`hg-cell ${tone}`} aria-label={`${head(d.date)} ${m.labels.round[r]}: ${h.tone[tone]}`}
                    onClick={() => go(`/round/${p.id}/${d.date}/${r}`)} />
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="legend">
        {LEGEND.map((t) => <span key={t}><i className={`hg-cell ${t}`} /> {h.tone[t]}</span>)}
      </div>
    </section>
  );
}

function activityText(it: ActivityItem): { title: string; detail: string; tone: string } {
  const who = it.by ? m.common.by(it.by.name) : '';
  if (it.kind === 'round') {
    const via = it.via ? m.via[it.via] : '';
    const detail = it.outcome === 'missed' ? h.activity.missedDetail
      : [it.skipReason ? h.activity.skipReason(m.labels.skipReason[it.skipReason]) : '', who, via].filter(Boolean).join(' · ');
    return { title: h.activity.round(it.round, m.labels.outcome[it.outcome]), detail, tone: STATE_TONE[it.outcome] };
  }
  const subject = it.subject ?? '';
  const title = it.kind === 'urgent_ack' ? h.activity.urgent_ack
    : it.kind === 'settings_update' ? h.activity.settings_update : h.activity[it.kind](subject);
  return { title, detail: who, tone: it.kind === 'urgent_ack' ? 'missed' : 'future' };
}

function dayLabel(at: string, today: string) {
  const day = dateKey(new Date(at));
  const diff = daysBetween(today, day);
  if (diff === 0) return m.common.today;
  if (diff === -1) return m.common.yesterday;
  return m.labels.weekdayShort[weekday(day)];
}

function Activity({ p, today }: { p: Patient; today: string }) {
  const q = useActivity(p.id);
  if (q.isPending) return <Loading />;
  if (q.isError) return <LoadError message={q.error.message} onRetry={() => void q.refetch()} />;
  const items = q.data.pages.flatMap((pg) => pg.items);
  return (
    <>
      <ul className="card activity">
        {items.map((it) => {
          const x = activityText(it);
          return (
            <li key={it.id}>
              <span className={`dot ${x.tone}`} aria-hidden="true" />
              <div className="grow">
                <p className="strong">{x.title}</p>
                {x.detail && <p className="muted small">{x.detail}</p>}
              </div>
              <span className="muted small nowrap">{dayLabel(it.at, today)} {fmtTime(new Date(it.at))}</span>
            </li>
          );
        })}
        {items.length === 0 && <li className="muted">{h.empty}</li>}
      </ul>
      {q.hasNextPage && (
        <button type="button" className="btn outline block" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          {q.isFetchingNextPage ? m.common.loading : h.more}
        </button>
      )}
    </>
  );
}

function CsvButton({ p, from, to }: { p: Patient; from: string; to: string }) {
  const csv = useHistoryCsv(p.id);
  const download = () => csv.mutate({ from, to }, {
    onSuccess: (blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = h.csvFile(from, to);
      // the link must be in the document, and the URL alive until the browser has started the download,
      // or Chrome drops the file name
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
  });
  return (
    <>
      <button type="button" className="btn outline block" disabled={csv.isPending} onClick={download}>{h.csv}</button>
      {csv.error && <p className="danger small center" role="alert">{csv.error.message}</p>}
    </>
  );
}

function PatientHistory({ p }: { p: Patient }) {
  const [days, setDays] = useState<Range>(7);
  // display only: the grid ends on the viewer's today in Thai time
  const today = dateKey(new Date());
  const from = addDays(today, 1 - days);
  const q = useHistory(p.id, from, today);
  return (
    <>
      <div className="seg" role="tablist" aria-label={h.rangeLabel}>
        {HISTORY_RANGES.map((n) => (
          <button key={n} type="button" role="tab" aria-selected={days === n} className={days === n ? 'on' : ''} onClick={() => setDays(n)}>{h.range(n)}</button>
        ))}
      </div>
      {q.isPending && <Loading />}
      {q.isError && <LoadError message={q.error.message} onRetry={() => void q.refetch()} />}
      {q.data && <><Stats data={q.data} /><Grid p={p} data={q.data} today={today} /></>}
      <CsvButton p={p} from={from} to={today} />
      <h2 className="section-title">{h.recent}</h2>
      <Activity p={p} today={today} />
    </>
  );
}

export function History({ patientId }: { patientId?: string }) {
  return (
    <PatientScope tab="history" patientId={patientId} title={h.title(7)}>
      {(p) => <PatientHistory p={p} />}
    </PatientScope>
  );
}
