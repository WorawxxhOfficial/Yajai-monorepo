/** LINE linking from the app side (FR-LINE-1…3, BRD 9.2). The webhook payload is LINE's own format. */
import { z } from 'zod';
import { DateKeySchema, InstantSchema, LinkCodeSchema, RoundKeySchema, SkipReasonSchema, UuidSchema } from '../primitives';

export const LINK_CODE_MINUTES = 10;

/** A group code belongs to one patient; a private code links the caller's own LINE (FR-LINE-2, FR-LINE-3). */
export const LinkCodeBodySchema = z.discriminatedUnion('purpose', [
  z.object({ purpose: z.literal('private') }).strict(),
  z.object({ purpose: z.literal('group'), patientId: UuidSchema }).strict(),
]);
export type LinkCodeBody = z.infer<typeof LinkCodeBodySchema>;

export const LinkCodeResponseSchema = z.object({
  code: LinkCodeSchema,
  expiresAt: InstantSchema,
  /** what to type in the chat, e.g. "ผูก 482913" for groups */
  instruction: z.string(),
  /** LINE_BOT_BASIC_ID, for the "add friend" link */
  botBasicId: z.string(),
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

/** Linked LINE chats of the signed-in user and of a patient's group, for settings (FR-LINE-7). */
export const LineStatusSchema = z.object({ privateLinked: z.boolean(), groupName: z.string().nullable(), groupLinked: z.boolean() });
