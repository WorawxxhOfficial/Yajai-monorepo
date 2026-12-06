import {
  OUTCOME_LABEL, ROUND_LABEL, SKIP_REASON_LABEL, type RoundKey, type SkipReason,
} from '@yajai/contract';
import { escalationSteps, fmtTime, parseDateKey, slotFor, stepFired, THAI_DAY_LONG, type EscalationStep } from '@yajai/domain';
import { back } from '../router';
import { useStore } from '../store/store';
import { NotFound, TopBar, toast } from '../ui/parts';
import { Icon } from '../ui/Icon';

function stepText(step: EscalationStep, short: string, group: string, now: Date, claimed: boolean) {
  const fired = stepFired(step, now);
  switch (step.kind) {
    case 'device': return `เครื่องและแอปเตือน${short}`;
    case 'repeat': return `เตือนซ้ำ + LINE ส่วนตัว${short}`;
    case 'caregiver': return 'LINE ส่วนตัวถึงคุณ (ผู้ดูแลหลัก)';
    case 'group':
      if (step.suppressed) return `งดแจ้งกลุ่ม “${group}” ช่วงกลางคืน`;
      return fired ? `แจ้งกลุ่ม “${group}” แล้ว · ${claimed ? 'มีคนรับเรื่องแล้ว' : 'ยังไม่มีใครรับเรื่อง'}` : `แจ้งกลุ่ม “${group}”`;
    case 'final': return 'เตือนผู้ดูแลครั้งสุดท้าย · เครื่องหยุดส่งเสียง';
    case 'close': return 'ปิดรอบอัตโนมัติ = พลาด';
  }
}

export function RoundDetail({ patientId, date, round }: { patientId: string; date: string; round: RoundKey }) {
  const s = useStore();
  const p = s.findPatient(patientId);
  if (!p) return <NotFound />;
  const r = s.round(patientId, date, round);
  const day = parseDateKey(date);
  const steps = escalationSteps(day, p.schedule, round, s.data.settings[patientId]);
  const refill = s.data.refill[patientId];
  const dayIndex = Math.round((day.getTime() - parseDateKey(refill.startDate).getTime()) / 86_400_000);
  const slot = dayIndex >= 0 && dayIndex < 7 ? slotFor(dayIndex, round) : null;
  const short = p.name;
  const open = r.state === 'alerting' || r.state === 'upcoming';
  const lastFired = [...steps].reverse().find((x) => stepFired(x, s.now));
  const isToday = date === s.data.seedDate;
  const snoozedUntil = r.snoozedUntil && r.snoozedUntil > s.now ? r.snoozedUntil : null;
  const phone = p.phone ?? '';

  const done = (msg: string) => { toast(msg); back('/'); };

  return (
    <div className="screen">
      <TopBar
        title={`${p.name} · รอบ${ROUND_LABEL[round]}`}
        sub={`${isToday ? '' : `วัน${THAI_DAY_LONG[day.getDay()]} · `}${fmtTime(r.start)} · ยา ${r.pills} เม็ด${slot ? ` · ช่องที่ ${slot}` : ''}`}
      />

      <section className="card">
        <ol className="timeline">
          {steps.map((st) => {
            const fired = stepFired(st, s.now);
            const current = open && st === lastFired && r.state === 'alerting';
            const cls = st.suppressed ? 'skip' : current ? 'current' : fired && open ? 'done' : !open ? 'past' : 'todo';
            return (
              <li key={st.kind} className={cls}>
                <span className="t-time">{st.time}</span>
                <span className="t-dot" aria-hidden="true" />
                <span className="t-text">{stepText(st, short, p.groupName ?? 'กลุ่มดูแล', s.now, !!r.record?.claimedBy)}</span>
              </li>
            );
          })}
        </ol>
        {snoozedUntil && <p className="small note-inline"><Icon name="clock" size={16} /> เลื่อนเตือนไว้ถึง {fmtTime(snoozedUntil)}</p>}
      </section>

      {r.state === 'alerting' && (
        <>
          <button type="button" className="bigaction" onClick={() => { s.confirmTaken(patientId, date, round); done(`ปิดรอบ${ROUND_LABEL[round]}แล้ว · หยุดแจ้งเตือนทั้งหมด`); }}>
            <strong>กินแล้ว (ลืมกด)</strong>
            <span>ปิดรอบ · บันทึกว่าน้องเอเป็นคนยืนยัน</span>
          </button>
          <div className="grid2">
            <button type="button" className="btn outline" disabled={!!r.record?.snoozedUntil}
              onClick={() => { s.snooze(patientId, date, round); toast('เลื่อนเตือนอีก 15 นาที'); }}>
              {r.record?.snoozedUntil ? 'เลื่อนเตือนแล้ว' : 'เตือนอีก 15 นาที'}
            </button>
            <a className="btn outline" href={`tel:${phone.replace(/-/g, '')}`}><Icon name="phone" size={18} /> โทร</a>
          </div>
        </>
      )}

      {open && (
        <section className="card">
          <p className="strong">ข้ามรอบนี้ เพราะ</p>
          <div className="chiprow">
            {(Object.keys(SKIP_REASON_LABEL) as SkipReason[]).map((k) => (
              <button key={k} type="button" className="chip" onClick={() => { s.skip(patientId, date, round, k); done(`ข้ามรอบ${ROUND_LABEL[round]} · ${SKIP_REASON_LABEL[k]}`); }}>
                {SKIP_REASON_LABEL[k]}
              </button>
            ))}
          </div>
          <p className="muted small">ยาของรอบที่ข้ามจะถูกส่งลงกล่องเก็บด้านหลังเครื่อง</p>
        </section>
      )}

      {!open && (
        <section className={`card result ${r.state}`}>
          <p className="strong">{OUTCOME_LABEL[r.state as keyof typeof OUTCOME_LABEL]}</p>
          <p className="muted small">
            {r.record?.at ? `${fmtTime(new Date(r.record.at))} · ` : `${fmtTime(r.closeAt)} · `}
            {r.state === 'missed' ? 'ไม่มีใครจัดการ ระบบปิดรอบอัตโนมัติ' : `โดย ${s.memberName(patientId, r.record?.by)}`}
            {r.record?.reason ? ` · เหตุผล: ${SKIP_REASON_LABEL[r.record.reason]}` : ''}
          </p>
          {r.state === 'missed' && (
            <button type="button" className="btn outline block" onClick={() => { s.confirmTaken(patientId, date, round); done('บันทึกย้อนหลังว่ากินแล้ว'); }}>
              ยืนยันว่ากินแล้ว (บันทึกย้อนหลัง)
            </button>
          )}
        </section>
      )}

      {r.state === 'alerting' && (
        <p className="muted small center">ถ้าไม่มีใครจัดการ ระบบปิดรอบเป็น “พลาด” อัตโนมัติเวลา {fmtTime(r.closeAt)}</p>
      )}
      {r.state === 'upcoming' && <p className="muted small center">ยังไม่ถึงเวลา · เครื่องจะเริ่มเตือนเวลา {fmtTime(r.start)}</p>}
    </div>
  );
}
