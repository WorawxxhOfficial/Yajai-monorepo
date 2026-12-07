import { ROUND_LABEL } from '@yajai/contract';
import { fmtTime } from '@yajai/domain';
import { back, go } from '../router';
import { useStore } from '../store/store';
import { NotFound, toast } from '../ui/parts';
import { Icon } from '../ui/Icon';

export function Urgent({ patientId }: { patientId: string }) {
  const s = useStore();
  const p = s.findPatient(patientId);
  if (!p) return <NotFound />;
  const u = s.urgent(patientId);
  if (!u) {
    return (
      <div className="screen urgent-screen calm">
        <p className="center strong">ไม่มีการแจ้งด่วนตอนนี้</p>
        <button type="button" className="btn primary block" onClick={() => go('/')}>กลับหน้าภาพรวม</button>
      </div>
    );
  }
  const device = s.data.devices[p.deviceId];
  const neighbour = p.members.find((m) => m.role === 'group');
  const short = p.name;

  return (
    <div className="screen urgent-screen">
      <button type="button" className="icon-btn ghost" aria-label="ย้อนกลับ" onClick={() => back('/')}><Icon name="back" /></button>
      <div className="urgent-head">
        <span className="urgent-icon"><Icon name="alert" size={36} /></span>
        <p className="eyebrow danger">แจ้งด่วน</p>
        <h1>{p.name}พลาดยา<br />2 รอบติดกัน</h1>
        <p>รอบ{u.rounds.map((r) => `${ROUND_LABEL[r.round]} ${fmtTime(r.start)}`).join(' และ')}</p>
        <p>อาจไม่สบายหรือต้องการความช่วยเหลือ</p>
      </div>

      <dl className="card facts">
        <div><dt>เครื่องจ่ายยา</dt><dd>{device.online ? 'ออนไลน์' : 'ออฟไลน์'} · ไม่มีการกดปุ่ม</dd></div>
        <div><dt>ถาดรับยา</dt><dd>{device.trayHasPills ? 'มียาค้าง' : 'ว่าง'}</dd></div>
        <div><dt>แจ้งไปที่</dt><dd>คุณ + กลุ่ม{p.groupName ?? 'ดูแล'}</dd></div>
      </dl>

      <a className="btn danger block" href={`tel:${(p.phone ?? '').replace(/-/g, '')}`}><Icon name="phone" size={18} /> โทรหา{short}ตอนนี้</a>
      {neighbour && (
        <button type="button" className="btn danger-outline block"
          onClick={() => toast(`ส่งข้อความในกลุ่ม LINE ขอให้${neighbour.name}ไปดูแล้ว (ตัวอย่าง)`)}>
          ขอให้{neighbour.name} ({neighbour.relation}) ไปดู
        </button>
      )}
      <button type="button" className="btn primary block"
        onClick={() => { s.ackUrgent(patientId, u.lastMissedId); toast('บันทึกแล้ว · หยุดแจ้งด่วน'); go('/'); }}>
        ตรวจสอบแล้ว {short}ปลอดภัย
      </button>
      <p className="small center muted">ถ้ายังไม่มีใครกด “ตรวจสอบแล้ว” จะเตือนซ้ำทุก 60 นาที (สูงสุด 2 ครั้ง)</p>
    </div>
  );
}
