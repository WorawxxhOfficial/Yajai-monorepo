import { addDays, adherence, dateKey, daysBetween, fmtPercent, fmtTime, weekday } from '@yajai/domain';
import { m } from '../../messages';
import { go } from '../../router';
import { PageHead, STATE_TONE } from '../../ui/parts';
import { PatientSwitch } from '../PatientSwitch';
import { useStore, type DayRound } from '../store';

const LEGEND = ['ok', 'late', 'ok-soft', 'skip', 'missed'] as const;

export function History() {
  const s = useStore();
  const pid = s.data.activePatientId;
  const p = s.patient(pid);
  const rounds = s.roundsWithMeds(pid);
  const days = Array.from({ length: 7 }, (_, i) => addDays(s.today, i - 6));
  const grid: DayRound[][] = days.map((d) => s.dayRounds(pid, d));
  const all = grid.flat();
  const a = adherence(all.map((r) => r.state));
  const count = (st: string) => all.filter((r) => r.state === st).length;
  const items = s.activity(pid).slice(0, 12);
  const h = m.history;

  return (
    <div className="screen">
      <PageHead eyebrow={p.name} title={h.title} />
      <PatientSwitch />

      <section className="card statcard">
        <div>
          <p className="big">{fmtPercent(a.percent)}</p>
          <p className="muted small">{h.takenOf(a.taken, a.total)}</p>
        </div>
        <dl className="mini">
          <div><dt>{h.late}</dt><dd>{count('late')}</dd></div>
          <div><dt>{h.confirmed}</dt><dd>{count('confirmed')}</dd></div>
          <div><dt>{h.skipped}</dt><dd>{count('skipped')}</dd></div>
          <div><dt>{h.missed}</dt><dd className={count('missed') ? 'danger' : ''}>{count('missed')}</dd></div>
        </dl>
      </section>

      <section className="card">
        <div className="hgrid" style={{ gridTemplateColumns: `3.2rem repeat(7, 1fr)` }}>
          <span />
          {days.map((d, i) => (
            <span key={d} className={`hg-head ${i === 6 ? 'today' : ''}`}>{i === 6 ? m.common.today : m.labels.weekdayShort[weekday(d)]}</span>
          ))}
          {rounds.map((r, ri) => (
            <div key={r} className="hg-row">
              <span className="hg-label">{m.labels.round[r]}</span>
              {grid.map((day, di) => {
                const v = day[ri];
                return (
                  <button key={v.date} type="button" className={`hg-cell ${STATE_TONE[v.state]}`}
                    aria-label={`${m.labels.weekdayShort[weekday(days[di])]} ${m.labels.round[r]}: ${h.tone[STATE_TONE[v.state]]}`}
                    onClick={() => go(`/round/${pid}/${v.date}/${r}`)} />
                );
              })}
            </div>
          ))}
        </div>
        <div className="legend">
          {LEGEND.map((t) => <span key={t}><i className={`hg-cell ${t}`} /> {h.tone[t]}</span>)}
        </div>
      </section>

      <h2 className="section-title">{h.recent}</h2>
      <ul className="card activity">
        {items.map((it) => (
          <li key={it.key}>
            <span className={`dot ${it.tone}`} aria-hidden="true" />
            <div className="grow">
              <p className="strong">{it.title}</p>
              <p className="muted small">{it.detail}</p>
            </div>
            <span className="muted small nowrap">{dayLabel(it.at, s.today)} {fmtTime(it.at)}</span>
          </li>
        ))}
        {items.length === 0 && <li className="muted">{h.empty}</li>}
      </ul>
    </div>
  );
}

function dayLabel(d: Date, today: string) {
  const day = dateKey(d);
  const diff = daysBetween(today, day);
  if (diff === 0) return m.common.today;
  if (diff === -1) return m.common.yesterday;
  return m.labels.weekdayShort[weekday(day)];
}
