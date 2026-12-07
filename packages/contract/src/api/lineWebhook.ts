/**
 * The part of LINE's webhook body the server reads (FR-LINE-2…7). LINE adds fields over time, so objects are
 * loose; each event is checked on its own so one unknown event does not drop the rest.
 */
import { z } from 'zod';

const id = z.string().min(1).max(100);

export const LineSourceSchema = z.discriminatedUnion('type', [
  z.looseObject({ type: z.literal('user'), userId: id }),
  z.looseObject({ type: z.literal('group'), groupId: id, userId: id.optional() }),
  z.looseObject({ type: z.literal('room'), roomId: id, userId: id.optional() }),
]);
export type LineSource = z.infer<typeof LineSourceSchema>;

export const LineEventSchema = z.looseObject({
  type: z.string().max(40),
  timestamp: z.number(),
  source: LineSourceSchema.optional(),
  replyToken: z.string().max(200).optional(),
  webhookEventId: z.string().max(100).optional(),
  message: z.looseObject({ type: z.string().max(40), text: z.string().max(5000).optional() }).optional(),
  postback: z.looseObject({ data: z.string().max(300) }).optional(),
});
export type LineEvent = z.infer<typeof LineEventSchema>;

/** LINE sends at most a few events per call; 100 bounds the work of one request. */
export const LineWebhookBodySchema = z.looseObject({ destination: z.string().max(100).optional(), events: z.array(z.unknown()).max(100) });
