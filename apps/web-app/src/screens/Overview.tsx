import { ROUND_LABEL, type EscalationSettings } from '@yajai/contract';
import {
  escalationSteps, fmtTime, isLowStock, refillDueDate, refillPlan, remainingRounds, required, stepFired, THAI_DAY_LONG, weekday,
} from '@yajai/domain';
import type { Patient } from '../store/demoTypes';
import { go } from '../router';
import { useStore, type DayRound } from '../store/store';
import { Avatar, PageHead, roundChipText } from '../ui/parts';
import { Icon } from '../ui/Icon';

function stageText(p: Patient, r: DayRound, settings: EscalationSettings, now: Date, groupClaimed: boolean) {
  if (r.snoozedUntil && r.snoozedUntil > now) return `เลื่อนเตือนถึง ${fmtTime(r.snoozedUntil)}`;
  const steps = escalationSteps(r.date, p.schedule, r.round, settings, r.facts.snoozes).filter((s) => stepFired(s, now));
  const last = steps[steps.length - 1]?.kind;
  if (last === 'group' || last === 'final') return groupClaimed ? 'แจ้งกลุ่มแล้ว · มีคนรับเรื่องแล้ว' : 'แจ้งกลุ่มแล้ว · ยังไม่มีใครรับเรื่อง';
  if (last === 'caregiver') return 'ส่ง LINE ถึงคุณแล้ว';
  return 'เครื่องกำลังเตือน';
}

function PatientCard({ patientId }: { patientId: string }) {
  const s = useStore();
  const p = s.patient(patientId);
  const device = s.data.devices[p.deviceId];
  const rounds = s.dayRounds(patientId, s.today);
  const alerting = rounds.find((r) => r.state === 'alerting');
  const urgent = s.urgent(patientId);
  const done = rounds.filter((r) => ['on_time', 'late', 'confirmed'].includes(r.state)).length;
  const due = rounds.filter((r) => r.state !== 'upcoming').length;
  const allGood = !alerting && !urgent && rounds.every((r) => r.state !== 'missed');
  const highlight = urgent ? 'urgent' : alerting ? 'alert' : '';

  return (
    <article className={`card patient-card ${highlight}`}>
      <div className="row">
        <Avatar initial={p.initial} tone={patientId === 'malee' ? 'peach' : 'sky'} />
        <div className="grow">
          <h2>{p.name}</h2>
          <p className="muted small">เครื่อง {p.deviceId} · {device.online ? 'ออนไลน์' : 'ออฟไลน์'}</p>
        </div>
        {allGood && <span className="pill ok">เรียบร้อย</span>}
      </div>

      {urgent ? (
        <div className="notice urgent">
          <p className="notice-title"><Icon name="alert" size={18} /> แจ้งด่วน: พลาดยา 2 รอบติดกัน</p>
          <p className="small">{urgent.rounds.map((r) => `${ROUND_LABEL[r.round]} ${fmtTime(r.start)}`).join(' และ ')} · อาจไม่สบายหรือต้องการความช่วยเหลือ</p>
          <button type="button" className="btn danger block" onClick={() => go(`/urgent/${patientId}`)}>ดูรายละเอียดและติดต่อ</button>
        </div>
      ) : alerting ? (
        <div className="notice alert">
          <p className="notice-title">รอบ{ROUND_LABEL[alerting.round]}ยังไม่ได้กิน</p>
          <p className="small">เลยเวลามา {alerting.minutesLate} นาที · {stageText(p, alerting, s.data.settings[patientId], s.now, !!alerting.record?.claimedBy)}</p>
          <button type="button" className="btn primary block" onClick={() => go(`/round/${patientId}/${alerting.date}/${alerting.round}`)}>จัดการรอบนี้</button>
        </div>
      ) : (
        <p className="muted small">วันนี้กินครบ {done}/{due} รอบ{due < rounds.length ? ` · รอบถัดไป ${fmtTime(required(rounds.find((r) => r.state === 'upcoming'), 'upcoming round').start)}` : ''}</p>
      )}

      <div className="chips4">
        {rounds.map((r) => {
          const c = roundChipText(r);
          return (
            <button key={r.round} type="button" className={`rchip ${c.tone}`} onClick={() => go(`/round/${patientId}/${r.date}/${r.round}`)}>
              <span>{c.top}</span><small>{c.bottom}</small>
            </button>
          );
        })}
      </div>
    </article>
  );
}

export function Overview() {
  const s = useStore();
  const lowStock = s.data.patients
    .map((p) => {
      const plan = refillPlan(s.medsOf(p.id));
      const { startDate } = s.refill(p.id);
      return { p, left: remainingRounds(plan, startDate, p.schedule, s.now), due: refillDueDate(plan, startDate) };
    })
    .filter((x) => isLowStock(x.left, s.data.settings[x.p.id].lowStockRounds));

  return (
    <div className="screen">
      <PageHead eyebrow="ผู้ดูแลหลัก" title="สวัสดี น้องเอ" />
      {s.data.patients.map((p) => <PatientCard key={p.id} patientId={p.id} />)}

      {lowStock.map(({ p, left, due }) => (
        <div key={p.id} className="card row stock">
          <span className="stock-icon"><Icon name="info" size={18} /></span>
          <div className="grow">
            <p className="strong">ยาของ{p.name.replace('คุณ', '')}เหลือ {left} รอบ</p>
            {due && <p className="muted small">ควรเติมภายในวัน{THAI_DAY_LONG[weekday(due)]}</p>}
          </div>
          <button type="button" className="link" onClick={() => { s.setActivePatient(p.id); go('/refill'); }}>เติมยา</button>
        </div>
      ))}

      <div className="quick3">
        <button type="button" className="quick" onClick={() => go('/meds')}><Icon name="pill" /><span>ตารางยา</span></button>
        <button type="button" className="quick" onClick={() => go('/history')}><Icon name="chart" /><span>ประวัติ</span></button>
        <button type="button" className="quick" onClick={() => go('/settings')}><Icon name="users" /><span>สมาชิก</span></button>
      </div>
    </div>
  );
}
