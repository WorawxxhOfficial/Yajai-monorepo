/**
 * Every message the server sends to LINE and Web Push, in Thai (FR-LINE-5, FR-LINE-6, FR-PUSH-4).
 * Group messages never carry health notes, and carry drug names only when the setting allows (BRD 4.3 rule 6).
 */
import {
  ROUND_LABEL, SKIP_REASON_LABEL, SkipReasonSchema, type DateKey, type PostbackAction, type PushPayload, type RoundKey,
  type RoundOutcome, type SkipReason,
} from '@yajai/contract';
import { fmtTime } from '@yajai/domain';
import type { LineMessage } from './notifier';
import { encodePostback, postbackExpiry } from './postback';

const TEAL = '#0E6A65';
const ORANGE = '#E07A2F';
const RED = '#C8412F';

/** What a message about one round needs to know. */
export interface RoundContext {
  patientId: string;
  patientName: string;
  /** the patient's phone, for the "โทรหา" button; never shown to the group */
  phone: string | null;
  date: DateKey;
  round: RoundKey;
  /** "HH:MM" start of the round */
  time: string;
  pills: number;
  /** null when hidden from this audience */
  drugNames: string[] | null;
  appUrl: string;
  postbackKey: Buffer;
  now: Date;
}

const roundUrl = (c: RoundContext) => `${c.appUrl.replace(/\/$/, '')}/#/round/${c.patientId}/${c.date}/${c.round}`;
const roundName = (r: RoundKey) => `รอบ${ROUND_LABEL[r]}`;

function postback(c: RoundContext, a: PostbackAction, label: string, s?: SkipReason) {
  const data = encodePostback(c.postbackKey, { a, p: c.patientId, d: c.date, r: c.round, x: postbackExpiry(c.now), ...(s ? { s } : {}) });
  return { type: 'postback', label, data, displayText: label };
}

const button = (action: Record<string, unknown>, primary = false) => ({
  type: 'button', action, style: primary ? 'primary' : 'secondary', color: primary ? TEAL : undefined, height: 'sm',
});

const text = (t: string, extra: Record<string, unknown> = {}) => ({ type: 'text', text: t, wrap: true, ...extra });

/** A Flex bubble: coloured header line, body lines, buttons. */
function bubble(alt: string, title: string, color: string, lines: string[], buttons: Record<string, unknown>[]): LineMessage {
  return {
    type: 'flex',
    altText: alt,
    contents: {
      type: 'bubble',
      header: { type: 'box', layout: 'vertical', backgroundColor: color, contents: [text(title, { color: '#FFFFFF', weight: 'bold', size: 'lg' })] },
      body: { type: 'box', layout: 'vertical', spacing: 'sm', contents: lines.map((l) => text(l, { size: 'md' })) },
      ...(buttons.length > 0 ? { footer: { type: 'box', layout: 'vertical', spacing: 'sm', contents: buttons } } : {}),
    },
  };
}

const plain = (t: string): LineMessage => ({ type: 'text', text: t });

function doseLine(c: RoundContext): string {
  const names = c.drugNames && c.drugNames.length > 0 ? ` (${c.drugNames.join(', ')})` : '';
  return `${roundName(c.round)} ${c.time} · ${c.pills} เม็ด${names}`;
}

// ------------------------------------------------------------------ round reminders (BRD 4.3)

/**
 * `repeat`: LINE to the patient. A patient may not confirm for themselves (BRD 9.4): the pills come from the
 * device, so the message points there, offers the 10-minute snooze (BRD 4.4) and opens the app.
 */
export const patientReminder = (c: RoundContext): LineMessage[] => [bubble(
  `ถึงเวลากินยา${roundName(c.round)}แล้ว`, 'ถึงเวลากินยาแล้ว', ORANGE,
  [doseLine(c), 'กดปุ่มใหญ่ที่เครื่องเพื่อรับยา'],
  [button(postback(c, 'snooze', 'เตือนอีก 10 นาที'), true), button({ type: 'uri', label: 'เปิดแอป', uri: roundUrl(c) })],
)];

/** `caregiver` and `final`: LINE to each caregiver with the four buttons of FR-LINE-6. */
export function caregiverReminder(c: RoundContext, minutesLate: number, final: boolean): LineMessage[] {
  const buttons = [
    button(postback(c, 'confirm', 'กินแล้ว (ลืมกด)'), true),
    ...(c.phone ? [button({ type: 'uri', label: `โทรหา${c.patientName}`.slice(0, 20), uri: `tel:${c.phone.replace(/[^\d+]/g, '')}` })] : []),
    button(postback(c, 'snooze', 'เตือนอีก 15 นาที')),
    button(postback(c, 'skip', 'ข้ามรอบนี้')),
  ];
  const title = final ? `${c.patientName} ยังไม่ได้กินยา (เตือนครั้งสุดท้าย)` : `${c.patientName} ยังไม่ได้กินยา`;
  return [bubble(title, title, final ? RED : ORANGE, [doseLine(c), `เลยเวลามา ${minutesLate} นาที`], buttons)];
}

/** `group`: the care group with the claim buttons (BRD 4.5). */
export const groupReminder = (c: RoundContext, minutesLate: number): LineMessage[] => [bubble(
  `${c.patientName} ยังไม่ได้กินยา${roundName(c.round)}`, `${c.patientName} ยังไม่ได้กินยา`, ORANGE,
  [doseLine(c), `เลยเวลามา ${minutesLate} นาที ใครช่วยดูได้บ้าง`],
  [
    button(postback(c, 'claim_call', 'ฉันจะโทรถาม'), true),
    button(postback(c, 'claim_visit', 'ฉันไปดูให้')),
    button(postback(c, 'group_confirm', 'ยืนยันว่ากินแล้ว')),
  ],
)];

const OUTCOME_TEXT: Record<RoundOutcome, string> = {
  on_time: 'กินยาแล้ว', late: 'กินยาแล้ว', confirmed: 'ยืนยันว่ากินยาแล้ว', skipped: 'ข้ามรอบนี้', missed: 'พลาดยา',
};

/** Close-out to a group that was told about the round (BRD 4.3 rule 1). */
export function groupClosed(c: RoundContext, outcome: RoundOutcome, at: Date | null, by: string | null): LineMessage[] {
  const when = at ? ` ${fmtTime(at)}` : '';
  const who = by ? ` (${by})` : '';
  return [plain(`${c.patientName}${OUTCOME_TEXT[outcome]}${roundName(c.round)}แล้ว${when}${who} · ปิดรอบ`)];
}

/** "Taken" note to the group when the setting is on (BRD 4.3 rule 5). */
export const groupTaken = (c: RoundContext, at: Date): LineMessage[] =>
  [plain(`✓ ${c.patientName}กินยา${roundName(c.round)}แล้ว ${fmtTime(at)}`)];

// ------------------------------------------------------------------ urgent, tray, device

/** Urgent alert to caregivers (BRD 4.6), with the ack button. */
export const urgentCaregiver = (c: RoundContext, renotify: number): LineMessage[] => [bubble(
  `แจ้งด่วน: ${c.patientName} พลาดยา 2 รอบติดกัน`, renotify > 0 ? `แจ้งด่วนซ้ำ (${renotify})` : 'แจ้งด่วน', RED,
  [`${c.patientName} พลาดยา 2 รอบติดกัน ล่าสุด${roundName(c.round)}`, 'กรุณาโทรหรือไปดูว่าปลอดภัยไหม'],
  [
    ...(c.phone ? [button({ type: 'uri', label: 'โทรหาตอนนี้', uri: `tel:${c.phone.replace(/[^\d+]/g, '')}` }, true)] : []),
    button(postback(c, 'urgent_ack', 'ตรวจสอบแล้ว ปลอดภัย'), !c.phone),
  ],
)];

export const urgentGroup = (c: RoundContext): LineMessage[] =>
  [plain(`แจ้งด่วน: ${c.patientName} พลาดยา 2 รอบติดกัน ใครอยู่ใกล้ช่วยไปดูหรือโทรหาด้วย`)];

export const trayLeft = (c: RoundContext): LineMessage[] =>
  [plain(`ยาค้างที่ถาด: เครื่องจ่ายยา${roundName(c.round)}ของ${c.patientName}แล้ว แต่ยังไม่มีใครหยิบเกิน 10 นาที`)];

export const lateDispense = (c: RoundContext): LineMessage[] =>
  [plain(`เครื่องของ${c.patientName}รายงานว่าจ่ายยา${roundName(c.round)}หลังปิดรอบ ระบบไม่ได้เปลี่ยนผลของรอบ กรุณาตรวจนาฬิกาเครื่อง`)];

// ------------------------------------------------------------------ Web Push (FR-PUSH-4: click opens the round)

export type PushKind = 'device' | 'caregiver' | 'final' | 'urgent' | 'tray' | 'late_dispense';

const PUSH_TEXT: Record<PushKind, (c: RoundContext) => { title: string; body: string }> = {
  device: (c) => ({ title: 'ถึงเวลากินยาแล้ว', body: doseLine(c) }),
  caregiver: (c) => ({ title: `${c.patientName} ยังไม่ได้กินยา`, body: doseLine(c) }),
  final: (c) => ({ title: `${c.patientName} ยังไม่ได้กินยา (ครั้งสุดท้าย)`, body: doseLine(c) }),
  urgent: (c) => ({ title: 'แจ้งด่วน', body: `${c.patientName} พลาดยา 2 รอบติดกัน` }),
  tray: (c) => ({ title: 'ยาค้างที่ถาด', body: `${c.patientName} ยังไม่ได้หยิบยา${roundName(c.round)}` }),
  late_dispense: (c) => ({ title: 'เครื่องจ่ายยาหลังปิดรอบ', body: `${c.patientName} ${roundName(c.round)}` }),
};

export function pushPayload(kind: PushKind, c: RoundContext): PushPayload {
  return { ...PUSH_TEXT[kind](c), url: roundUrl(c), tag: `${c.patientId}/${c.date}/${c.round}/${kind}` };
}

// ------------------------------------------------------------------ account

/** FR-AUTH-4: the reset link goes only to the LINE chat linked to that account. */
export const resetLinkMessage = (url: string, minutes: number): LineMessage[] =>
  [plain(`ตั้งรหัสผ่านยาใจใหม่ได้ที่ลิงก์นี้ (ใช้ได้ครั้งเดียว ภายใน ${minutes} นาที)\n${url}\nถ้าไม่ได้ขอ ไม่ต้องทำอะไร`)];

// ------------------------------------------------------------------ replies to webhook events

export const replies = {
  welcome: plain('สวัสดีครับ นี่คือยาใจ พิมพ์รหัส 6 หลักจากแอปเพื่อผูกบัญชี'),
  joinGroup: plain('สวัสดีครับ พิมพ์ "ผูก" ตามด้วยรหัส 6 หลักจากแอป เช่น ผูก 482913 เพื่อให้กลุ่มนี้รับแจ้งเตือนการกินยา'),
  linkedPrivate: (name: string) => plain(`ผูก LINE กับบัญชี ${name} แล้ว จะได้รับแจ้งเตือนทางนี้`),
  linkedGroup: (patient: string) => plain(`กลุ่มนี้เป็นกลุ่มดูแล${patient}แล้ว`),
  badCode: plain('รหัสไม่ถูกต้องหรือหมดอายุแล้ว ขอรหัสใหม่จากแอปได้เลย'),
  groupLinkedElsewhere: plain('กลุ่มนี้ผูกกับผู้ใช้ยาคนอื่นอยู่แล้ว'),
  closed: plain('รอบนี้ปิดแล้ว'),
  expired: plain('ปุ่มนี้หมดอายุแล้ว เปิดแอปเพื่อดูสถานะล่าสุด'),
  notLinked: plain('LINE นี้ยังไม่ได้ผูกกับบัญชีในแอป'),
  notAllowed: plain('บัญชีนี้ไม่มีสิทธิ์ทำรายการนี้'),
  claimedByOther: plain('มีคนรับเรื่องนี้แล้ว'),
  claimNeeded: plain('กด "ฉันจะโทรถาม" หรือ "ฉันไปดูให้" ก่อน คนที่รับเรื่องจึงยืนยันได้'),
  claimed: (name: string, visit: boolean) => plain(`${name} รับเรื่องแล้ว · ${visit ? 'จะไปดูให้' : 'จะโทรถาม'}`),
  done: (label: string) => plain(`บันทึกแล้ว: ${label}`),
  snoozed: (minutes: number) => plain(`เลื่อนเตือนไป ${minutes} นาทีแล้ว`),
  failed: (message: string) => plain(message),
  urgentAcked: plain('บันทึกแล้ว หยุดแจ้งด่วน'),
  /** "ข้ามรอบนี้" asks why next (FR-LINE-6) */
  skipWhy: (c: RoundContext): LineMessage => ({
    type: 'text',
    text: 'ข้ามรอบนี้เพราะอะไร',
    quickReply: { items: SkipReasonSchema.options.map((s) => ({ type: 'action', action: postback(c, 'skip_reason', SKIP_REASON_LABEL[s], s) })) },
  }),
};
