import { ROLE_LABEL, ROLE_RIGHTS, ROUND_KEYS, ROUND_LABEL } from '@yajai/contract';
import { fmtTime } from '@yajai/domain';
import { useStore } from '../store/store';
import { Avatar, PageHead, PatientSwitch, toast } from '../ui/parts';
import { Icon } from '../ui/Icon';

const GROUP_DELAYS = [20, 30, 45];

export function Settings() {
  const s = useStore();
  const pid = s.data.activePatientId;
  const p = s.patient(pid);
  const set = s.data.settings[pid];
  const device = s.data.devices[p.deviceId];
  const standalone = typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches;

  return (
    <div className="screen">
      <PageHead eyebrow={p.name} title="ตั้งค่า" />
      <PatientSwitch />

      <h2 className="section-title">สมาชิกที่ดูแล</h2>
      <ul className="card members">
        {p.members.map((m) => (
          <li key={m.id}>
            <Avatar initial={m.initial} tone={m.role === 'patient' ? 'peach' : m.role === 'caregiver' ? 'mint' : 'sand'} />
            <div className="grow">
              <p className="strong">{m.name}{m.id === s.me ? ' (คุณ)' : ''}{m.relation ? <span className="muted"> · {m.relation}</span> : null}</p>
              <p className="muted small">{ROLE_LABEL[m.role]} · {ROLE_RIGHTS[m.role]}</p>
            </div>
          </li>
        ))}
        <li>
          <button type="button" className="link" onClick={() => toast('ลิงก์เชิญจะส่งผ่าน LINE ในเวอร์ชันจริง')}>+ เชิญสมาชิกผ่าน LINE</button>
        </li>
      </ul>

      <h2 className="section-title">เวลาแต่ละรอบ</h2>
      <section className="card grid4 times">
        {ROUND_KEYS.map((r) => <div key={r}><small className="muted">{ROUND_LABEL[r]}</small><p className="strong">{p.schedule[r]}</p></div>)}
      </section>

      <h2 className="section-title">การแจ้งเตือน</h2>
      <section className="card">
        <ol className="ladder">
          <li><b>ตรงเวลา</b> เครื่องส่งเสียง + แอปเตือนผู้ใช้ยา</li>
          <li><b>+{set.repeatPatient} นาที</b> เตือนซ้ำ + LINE ส่วนตัวผู้ใช้ยา</li>
          <li><b>+{set.caregiver} นาที</b> LINE ส่วนตัวถึงผู้ดูแลหลัก</li>
          <li><b>+{set.group} นาที</b> แจ้งกลุ่ม “{p.groupName ?? 'ดูแล'}”</li>
          <li><b>+{set.finalCaregiver} นาที</b> เตือนผู้ดูแลครั้งสุดท้าย</li>
        </ol>
        <div className="field">
          <span>แจ้งกลุ่มหลังเลยเวลา</span>
          <div className="grid3">
            {GROUP_DELAYS.map((m) => (
              <button key={m} type="button" className={`toggle ${set.group === m ? 'on' : ''}`} aria-pressed={set.group === m}
                onClick={() => s.setGroupDelay(pid, m)}>{m} นาที</button>
            ))}
          </div>
        </div>
        <label className="switchrow">
          <span>
            <span className="strong block">ซ่อนชื่อยาในกลุ่ม LINE</span>
            <span className="muted small">กลุ่มจะเห็นแค่ “ยารอบเช้า 4 เม็ด”</span>
          </span>
          <input type="checkbox" className="switch" checked={set.hideDrugNames} onChange={(e) => s.setHideDrugNames(pid, e.target.checked)} />
        </label>
        <p className="muted small"><Icon name="clock" size={14} /> ช่วง {set.nightStart}–{set.nightEnd} ไม่แจ้งกลุ่ม แจ้งเฉพาะผู้ดูแลหลัก</p>
      </section>

      <h2 className="section-title">เครื่องจ่ายยา</h2>
      <dl className="card facts">
        <div><dt>รหัสเครื่อง</dt><dd>{p.deviceId}</dd></div>
        <div><dt>สถานะ</dt><dd className={device.online ? 'ok-text' : 'danger'}>{device.online ? 'ออนไลน์' : 'ออฟไลน์'}</dd></div>
        <div><dt>ติดต่อล่าสุด</dt><dd>{fmtTime(new Date(device.lastSeen))}</dd></div>
        <div><dt>เฟิร์มแวร์</dt><dd>{device.fw}</dd></div>
      </dl>

      {!standalone && (
        <>
          <h2 className="section-title">ติดตั้งเป็นแอป</h2>
          <section className="card small">
            <p><b>iPhone:</b> เปิดใน Safari → ปุ่มแชร์ → “เพิ่มไปยังหน้าจอโฮม” (ต้องติดตั้งก่อนจึงจะรับการแจ้งเตือนได้)</p>
            <p><b>Android:</b> เปิดใน Chrome → เมนู ⋮ → “ติดตั้งแอป”</p>
          </section>
        </>
      )}

      <h2 className="section-title">ข้อมูลตัวอย่าง</h2>
      <section className="card">
        <p className="muted small">แอปนี้ใช้ข้อมูลจำลอง ยังไม่ได้ต่อกับเครื่องจริง ทุกอย่างเก็บไว้ในเครื่องนี้เท่านั้น</p>
        <button type="button" className="btn outline block" onClick={() => {
          if (!window.confirm('ล้างข้อมูลและเริ่มข้อมูลตัวอย่างใหม่?')) return;
          s.reset(); toast('เริ่มข้อมูลตัวอย่างใหม่แล้ว');
        }}>เริ่มข้อมูลตัวอย่างใหม่</button>
      </section>
    </div>
  );
}
