/** LINE linking from the app side (FR-LINE-1…3, BRD 9.2). The webhook payload is LINE's own format. */
import { z } from 'zod';
import { DateKeySchema, InstantSchema, LinkCodeSchema, RoundKeySchema, SkipReasonSchema, UuidSchema } from '../primitives';

export const LINK_CODE_MINUTES = 10;

/**
 * `POST /patients/:id/line/link-code`: `patient` links the patient's own LINE chat (FR-LINE-2, code made on the
 * patient's page), `group` makes a LINE group the patient's care group (FR-LINE-3). `POST /me/line/link-code`
 * takes no body and links the caller's own LINE.
 */
export const LinkCodeBodySchema = z.object({ purpose: z.enum(['patient', 'group']) }).strict();
export type LinkCodeBody = z.infer<typeof LinkCodeBodySchema>;

export const LinkCodeResponseSchema = z.object({
  code: LinkCodeSchema,
  expiresAt: InstantSchema,
  /** what to type in the chat, e.g. "ผูก 482913" for groups */
  instruction: z.string(),
  /** LINE_BOT_BASIC_ID, for the "add friend" link; null when LINE is not set up */
  botBasicId: z.string().nullable(),
});
export type LinkCodeResponse = z.infer<typeof LinkCodeResponseSchema>;

/** Postback data inside LINE buttons, signed with POSTBACK_SIGNING_KEY (FR-LINE-5). */
export const PostbackActionSchema = z.enum(['confirm', 'snooze', 'skip', 'skip_reason', 'claim_call', 'claim_visit', 'group_confirm', 'urgent_ack']);
export type PostbackAction = z.infer<typeof PostbackActionSchema>;

/** Buttons stop working after this long (FR-LINE-5); a closed round answers "รอบนี้ปิดแล้ว" anyway. */
export const POSTBACK_TTL_HOURS = 24;

/** What a signed postback carries. Short keys: LINE allows 300 characters of postback data. */
export const PostbackDataSchema = z.object({
  a: PostbackActionSchema,
  /** patient id */
  p: UuidSchema,
  d: DateKeySchema,
  r: RoundKeySchema,
  /** expiry, epoch seconds */
  x: z.number().int(),
  /** skip reason, for `skip_reason` */
  s: SkipReasonSchema.optional(),
}).strict();
export type PostbackData = z.infer<typeof PostbackDataSchema>;

/** What is linked, for settings: shows "ยังไม่ได้เชื่อม" after a block or a kick (FR-LINE-7, BRD Q25). */
export const LineStatusSchema = z.object({
  /** the signed-in user's own LINE */
  meLinked: z.boolean(),
  /** the patient's own LINE */
  patientLinked: z.boolean(),
  groupLinked: z.boolean(),
  groupName: z.string().nullable(),
  /** LINE_BOT_BASIC_ID, for the "add friend" link; null when LINE is not set up */
  botBasicId: z.string().nullable(),
});
export type LineStatus = z.infer<typeof LineStatusSchema>;
