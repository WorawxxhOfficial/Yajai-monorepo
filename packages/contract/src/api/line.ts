/** LINE linking from the app side (FR-LINE-1…3, BRD 9.2). The webhook payload is LINE's own format. */
import { z } from 'zod';
import { InstantSchema, LinkCodeSchema } from '../primitives';

export const LINK_CODE_MINUTES = 10;

export const LinkCodeBodySchema = z.object({ purpose: z.enum(['private', 'group']) }).strict();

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
