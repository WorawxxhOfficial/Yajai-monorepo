import { ROUND_LABEL } from '@yajai/contract';
import { addDays, adherence, dateKey, daysBetween, fmtPercent, fmtTime, THAI_DAY_SHORT, weekday } from '@yajai/domain';
import { go } from '../router';
import { useStore, type DayRound } from '../store/store';
import { PageHead, PatientSwitch, STATE_TONE } from '../ui/parts';

const TONE_LABEL: Record<string, string> = {
  ok: 'ตรงเวลา', late: 'ช้า', 'ok-soft': 'ผู้ดูแลยืนยัน', skip: 'ข้าม', missed: 'พลาด', alert: 'กำลังเตือน', future: 'ยังไม่ถึง',
};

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

  return (
    <div className="screen">
      <PageHead eyebrow={p.name} title="ประวัติ 7 วัน" />
      <PatientSwitch />

      <section className="card statcard">
        <div>
          <p className="big">{fmtPercent(a.percent)}</p>
          <p className="muted small">กินยาครบ {a.taken} จาก {a.total} รอบ</p>
        </div>
        <dl className="mini">
          <div><dt>ช้า</dt><dd>{count('late')}</dd></div>
          <div><dt>ผู้ดูแลยืนยัน</dt><dd>{count('confirmed')}</dd></div>
          <div><dt>ข้าม</dt><dd>{count('skipped')}</dd></div>
          <div><dt>พลาด</dt><dd className={count('missed') ? 'danger' : ''}>{count('missed')}</dd></div>
        </dl>
      </section>

      <section className="card">
        <div className="hgrid" style={{ gridTemplateColumns: `3.2rem repeat(7, 1fr)` }}>
          <span />
          {days.map((d, i) => <span key={i} className={`hg-head ${i === 6 ? 'today' : ''}`}>{i === 6 ? 'วันนี้' : THAI_DAY_SHORT[weekday(d)]}</span>)}
          {rounds.map((r, ri) => (
            <div key={r} className="hg-row">
              <span className="hg-label">{ROUND_LABEL[r]}</span>
              {grid.map((day, di) => {
                const v = day[ri];
                return (
                  <button key={di} type="button" className={`hg-cell ${STATE_TONE[v.state]}`}
                    aria-label={`${THAI_DAY_SHORT[weekday(days[di])]} ${ROUND_LABEL[r]}: ${TONE_LABEL[STATE_TONE[v.state]]}`}
                    onClick={() => go(`/round/${pid}/${v.date}/${r}`)} />
                );
              })}
            </div>
          ))}
        </div>
        <div className="legend">
          {['ok', 'late', 'ok-soft', 'skip', 'missed'].map((t) => <span key={t}><i className={`hg-cell ${t}`} /> {TONE_LABEL[t]}</span>)}
        </div>
      </section>

      <h2 className="section-title">ล่าสุด</h2>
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
        {items.length === 0 && <li className="muted">ยังไม่มีประวัติ</li>}
      </ul>
    </div>
  );
}

function dayLabel(d: Date, today: string) {
  const day = dateKey(d);
  const diff = daysBetween(today, day);
  if (diff === 0) return 'วันนี้';
  if (diff === -1) return 'เมื่อวาน';
  return THAI_DAY_SHORT[weekday(day)];
}
