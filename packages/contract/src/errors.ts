/**
 * The one error shape the API returns (BRD 9.1): `{ error: { code, message, details } }`.
 * `message` is Thai text that can be shown to the user as is.
 */
import { z } from 'zod';

export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'INVALID_CREDENTIALS',
  'ACCOUNT_LOCKED',
  'EMAIL_TAKEN',
  'FORBIDDEN',
  'NOT_FOUND',
  'RATE_LIMITED',
  'IDEMPOTENCY_KEY_REQUIRED',
  'IDEMPOTENCY_KEY_REUSED',
  'ROUND_ALREADY_CLOSED',
  'ROUND_NOT_OPEN',
  'ROUND_HAS_NO_MEDS',
  'SNOOZE_LIMIT_REACHED',
  'BACKFILL_WINDOW_PASSED',
  'CLAIMED_BY_SOMEONE_ELSE',
  'URGENT_NOT_ACTIVE',
  'SCHEDULE_INVALID',
  'SLOT_OVERFILLED',
  'LAST_CAREGIVER',
  'INVITE_INVALID',
  'PATIENT_LIMIT_REACHED',
  'LINK_CODE_INVALID',
  'LINE_ALREADY_LINKED',
  'CLAIM_CODE_INVALID',
  'DEVICE_LOCKED',
  'DEVICE_ALREADY_PAIRED',
  'DEVICE_OFFLINE',
  'DEVICE_NOT_PAIRED',
  'ROUND_NOT_IN_TRAY',
  'PAIRING_EXPIRED',
  'REFILL_NOT_ACTIVE',
  'REFILL_DEVICE_NOT_READY',
  'CONFIRM_NAME_MISMATCH',
  'RESET_LINK_INVALID',
  'INTERNAL',
] as const;

export const ErrorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

/** HTTP status and default Thai message for every error code. */
export const ERROR_INFO: Record<ErrorCode, { status: number; message: string }> = {
  VALIDATION_FAILED: { status: 400, message: 'ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง' },
  UNAUTHENTICATED: { status: 401, message: 'กรุณาเข้าสู่ระบบ' },
  INVALID_CREDENTIALS: { status: 401, message: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง' },
  ACCOUNT_LOCKED: { status: 429, message: 'ลองผิดหลายครั้งเกินไป กรุณารอ 15 นาทีแล้วลองใหม่' },
  EMAIL_TAKEN: { status: 409, message: 'ใช้อีเมลนี้สมัครไม่ได้ ลองเข้าสู่ระบบหรือใช้อีเมลอื่น' },
  FORBIDDEN: { status: 403, message: 'คุณไม่มีสิทธิ์ทำรายการนี้' },
  NOT_FOUND: { status: 404, message: 'ไม่พบข้อมูล' },
  RATE_LIMITED: { status: 429, message: 'ทำรายการบ่อยเกินไป กรุณารอสักครู่' },
  IDEMPOTENCY_KEY_REQUIRED: { status: 400, message: 'คำขอไม่สมบูรณ์ กรุณาลองใหม่' },
  IDEMPOTENCY_KEY_REUSED: { status: 422, message: 'คำขอนี้ถูกใช้ไปแล้วกับข้อมูลอื่น กรุณาลองใหม่' },
  ROUND_ALREADY_CLOSED: { status: 409, message: 'รอบนี้มีคนจัดการไปแล้ว' },
  ROUND_NOT_OPEN: { status: 409, message: 'รอบนี้ยังทำรายการนี้ไม่ได้' },
  ROUND_HAS_NO_MEDS: { status: 409, message: 'รอบนี้ไม่มียา' },
  SNOOZE_LIMIT_REACHED: { status: 409, message: 'เลื่อนเตือนรอบนี้ครบจำนวนแล้ว' },
  BACKFILL_WINDOW_PASSED: { status: 409, message: 'บันทึกย้อนหลังได้ภายใน 24 ชั่วโมงหลังปิดรอบเท่านั้น' },
  CLAIMED_BY_SOMEONE_ELSE: { status: 409, message: 'มีคนรับเรื่องแล้ว' },
  URGENT_NOT_ACTIVE: { status: 409, message: 'ไม่มีการแจ้งด่วนตอนนี้' },
  SCHEDULE_INVALID: { status: 400, message: 'เวลารอบต้องเรียงจากเช้าไปก่อนนอน และห่างกันอย่างน้อย 60 นาที' },
  SLOT_OVERFILLED: { status: 400, message: 'ยาในช่องเดียวกันเกิน 8 เม็ด ใส่ไม่ได้' },
  LAST_CAREGIVER: { status: 409, message: 'ต้องเหลือผู้ดูแลหลักอย่างน้อย 1 คน' },
  INVITE_INVALID: { status: 410, message: 'ลิงก์เชิญหมดอายุหรือถูกใช้ไปแล้ว' },
  PATIENT_LIMIT_REACHED: { status: 409, message: 'ดูแลผู้ใช้ยาได้สูงสุด 50 คนต่อบัญชี' },
  LINK_CODE_INVALID: { status: 400, message: 'รหัสไม่ถูกต้องหรือหมดอายุ' },
  LINE_ALREADY_LINKED: { status: 409, message: 'บัญชี LINE นี้เชื่อมกับผู้ใช้อื่นอยู่แล้ว' },
  CLAIM_CODE_INVALID: { status: 400, message: 'รหัสเครื่องไม่ถูกต้อง' },
  DEVICE_LOCKED: { status: 429, message: 'ลองรหัสผิดหลายครั้งเกินไป กรุณารอ 1 ชั่วโมง' },
  DEVICE_ALREADY_PAIRED: { status: 409, message: 'เครื่องนี้จับคู่กับผู้ใช้ยาคนอื่นอยู่ ต้องยกเลิกการจับคู่ก่อน' },
  DEVICE_OFFLINE: { status: 409, message: 'เครื่องออฟไลน์อยู่ กรุณาตรวจสอบไฟและ Wi-Fi ของเครื่อง' },
  DEVICE_NOT_PAIRED: { status: 409, message: 'ยังไม่ได้จับคู่เครื่องจ่ายยา' },
  ROUND_NOT_IN_TRAY: { status: 409, message: 'ยารอบนี้ไม่ได้อยู่ในเครื่อง ให้ผู้ดูแลเติมยาก่อน' },
  PAIRING_EXPIRED: { status: 410, message: 'หมดเวลากดปุ่มที่เครื่อง กรุณาลองใหม่' },
  REFILL_NOT_ACTIVE: { status: 409, message: 'ไม่ได้อยู่ในโหมดเติมยา' },
  REFILL_DEVICE_NOT_READY: { status: 409, message: 'เครื่องยังหมุนไปไม่ถึงช่องนี้ กรุณารอสักครู่' },
  CONFIRM_NAME_MISMATCH: { status: 400, message: 'ชื่อที่พิมพ์ไม่ตรงกัน' },
  RESET_LINK_INVALID: { status: 400, message: 'ลิงก์ตั้งรหัสผ่านใหม่ใช้ไม่ได้หรือหมดอายุแล้ว ขอลิงก์ใหม่ได้' },
  INTERNAL: { status: 500, message: 'ระบบขัดข้อง กรุณาลองใหม่อีกครั้ง' },
};

export const ApiErrorBodySchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    message: z.string(),
    details: z.record(z.string(), z.unknown()),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>;
